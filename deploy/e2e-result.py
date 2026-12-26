#!/usr/bin/env python3
"""Turns a test run into result.json and a text summary (used by run-e2e.sh)."""

import argparse
import datetime
import json
import re
import shutil
import sys
from pathlib import Path

PASSED, RETRIED, FAILED, NOT_CHECKED = "passed", "passed on retry", "failed", "not checked"
KNOWN = "known failure"
OUTCOMES = (PASSED, RETRIED, FAILED, NOT_CHECKED, KNOWN)
# The one folder the test container can write to
FILES = "files"
# Dev's limits for one run's pictures (features/devtests)
MAX_SCREENSHOTS = 10
MAX_SCREENSHOT_BYTES = 500 * 1024
ANSI = re.compile(r"\x1b\[[0-9;]*m")


def redact(text, secrets):
    for secret in secrets:
        if secret:
            text = text.replace(secret, "[redacted]")
    return text


def clean(text, secrets):
    text = redact(ANSI.sub("", text or ""), secrets)
    lines = [line.rstrip() for line in text.splitlines() if line.strip()]
    return "\n".join(lines[:6])[:600]


def tests_in(suite):
    for spec in suite.get("specs", []):
        for test in spec.get("tests", []):
            yield spec.get("title", "?"), test
    for child in suite.get("suites", []):
        yield from tests_in(child)


def inside(out, path):
    """The container's file at this path, if it is a regular file really inside its own folder"""
    root = (out / FILES).resolve()
    file = out / FILES / path
    try:
        if file.is_symlink() or not file.is_file() or not file.resolve().is_relative_to(root):
            return None
    except (OSError, ValueError):
        return None
    return file


def errors_of(result):
    errors = result.get("errors") or ([result["error"]] if result.get("error") else [])
    return "\n".join(e.get("message", "") for e in errors)


def entry(name, test, out, secrets):
    results = test.get("results") or []
    last = results[-1] if results else {}
    notes = list(test.get("annotations", [])) + list(last.get("annotations", []))
    youtube = next((n.get("description", "") for n in notes if n.get("type") == "youtube"), None)
    status = test.get("status")
    reason = clean(errors_of(last), secrets)
    # Marks set by the last attempt itself (lib/fixtures.ts, knownFailure)
    marks = last.get("annotations", test.get("annotations", []))
    known = next((n.get("description", "") for n in marks if n.get("type") == "known failure"), None)
    stale = next((n.get("description", "") for n in marks if n.get("type") == "stale mark"), None)
    if status in ("expected", "flaky") and results and known is not None:
        outcome, reason = KNOWN, clean(known, secrets)
    elif status == "expected" and results:
        outcome, reason = PASSED, clean(stale or "", secrets)
    elif status == "flaky":
        outcome, reason = RETRIED, clean(errors_of(results[0]), secrets)
    elif youtube is not None:
        outcome, reason = NOT_CHECKED, clean("YouTube: " + youtube, secrets)
    else:
        outcome = FAILED
        reason = reason or "did not run"
    if outcome == KNOWN and len(results) > 1 and errors_of(results[0]):
        reason = clean(f"{reason}; first attempt: {errors_of(results[0])}", secrets)
    # Notes of every attempt: what a first try saw explains a pass on retry
    every = [n for r in results for n in r.get("annotations", [])] or marks
    said = [n.get("description", "") for n in every if n.get("type") == "note"]
    if said:
        reason = clean("\n".join([reason, *dict.fromkeys(said)]), secrets)
    screenshot = None
    for attachment in last.get("attachments", []):
        if attachment.get("name") == "screenshot" and attachment.get("path"):
            path = attachment["path"].removeprefix("/results/")
            if inside(out, path):
                screenshot = f"{FILES}/{path}"
    return {"name": name, "project": test.get("projectName", ""), "status": outcome,
            "reason": reason, "screenshot": screenshot}


def from_report(out, exit_code, secrets, limit_min=20):
    try:
        file = inside(out, "report.json")
        if not file:
            raise OSError("no report")
        report = json.loads(file.read_text())
    except (OSError, ValueError):
        why = f"the run hit its {limit_min} minute limit" if exit_code == 124 else f"the test container ended with code {exit_code}"
        return [failure("No result from the tests", why + "; see tests.log")]
    tests = [entry(name, test, out, secrets) for suite in report.get("suites", []) for name, test in tests_in(suite)]
    for error in report.get("errors", []):
        tests.append(failure("The test run", clean(error.get("message", ""), secrets)))
    if not tests:
        tests.append(failure("No test ran", f"the report is empty (code {exit_code})"))
    elif exit_code != 0 and all(t["status"] in (PASSED, RETRIED, KNOWN) for t in tests):
        tests.append(failure("The test run", f"ended with code {exit_code} although no test failed"))
    return tests


def failure(name, reason):
    return {"name": name, "project": "", "status": FAILED, "reason": reason, "screenshot": None}


def summary(result):
    tests = result["tests"]
    counts = ", ".join(f"{sum(t['status'] == s for t in tests)} {s}" for s in OUTCOMES)
    lines = [f"e2e {result['set']} {result['version']} ({result['commit'][:7]}) {result['start']} to {result['end']}: {counts}"]
    for test in tests:
        if test["status"] != PASSED or test["reason"]:
            first = test["reason"].splitlines()[0] if test["reason"] else ""
            lines.append(f"  {test['status'].upper()} [{test['project']}] {test['name']}: {first}")
    return "\n".join(lines)


def prepare_upload(run_dir, target):
    """What the runner posts to Dev: result.json with each screenshot as a number, and the pictures it may send"""
    result = json.loads((run_dir / "result.json").read_text())
    target.mkdir(parents=True, exist_ok=True)
    count = 0
    for test in result["tests"]:
        path, test["screenshot"] = test.get("screenshot"), None
        file = path and count < MAX_SCREENSHOTS and inside(run_dir, path.removeprefix(FILES + "/"))
        if file and file.stat().st_size <= MAX_SCREENSHOT_BYTES:
            shutil.copyfile(file, target / f"{count}.jpg")
            test["screenshot"] = count
            count += 1
    (target / "result.json").write_text(json.dumps(result) + "\n")


def session_secrets(path):
    if not path:
        return []
    try:
        session = json.loads(Path(path).read_text())
        return [c["value"] for c in session["cookies"] + session.get("spare", [])]
    except (OSError, ValueError, KeyError, TypeError):
        return []


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    if argv[:1] == ["--redact"]:
        secrets = session_secrets(argv[1])
        for line in sys.stdin:
            sys.stdout.write(redact(line, secrets))
            sys.stdout.flush()
        return
    if argv[:1] == ["--prepare-upload"]:
        prepare_upload(Path(argv[1]), Path(argv[2]))
        return
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", required=True)
    parser.add_argument("--commit", required=True)
    parser.add_argument("--version", default="")
    parser.add_argument("--start", required=True)
    parser.add_argument("--session")
    parser.add_argument("--set", choices=("short", "full"), default="short")
    parser.add_argument("--exit-code", type=int, default=0)
    parser.add_argument("--failure", nargs=2, metavar=("NAME", "REASON"))
    args = parser.parse_args(argv)
    out = Path(args.out)
    tests = [failure(*args.failure)] if args.failure else from_report(
        out, args.exit_code, session_secrets(args.session), 27 if args.set == "full" else 20)
    result = {"set": args.set, "version": args.version, "commit": args.commit, "start": args.start,
              "end": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "tests": tests}
    (out / "result.json").write_text(json.dumps(result, indent=1) + "\n")
    # The raw report holds more than result.json does; it is only needed to build it
    (out / FILES / "report.json").unlink(missing_ok=True)
    text = summary(result)
    (out / "summary.txt").write_text(text + "\n")
    print(text)


if __name__ == "__main__":
    main()
