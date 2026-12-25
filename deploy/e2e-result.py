#!/usr/bin/env python3
"""Turns a test run into result.json and a text summary (used by run-e2e.sh)."""

import argparse
import datetime
import json
import re
from pathlib import Path

PASSED, RETRIED, FAILED, NOT_CHECKED = "passed", "passed on retry", "failed", "not checked"
ANSI = re.compile(r"\x1b\[[0-9;]*m")


def clean(text, secrets):
    text = ANSI.sub("", text or "")
    for secret in secrets:
        if secret:
            text = text.replace(secret, "[redacted]")
    lines = [line.rstrip() for line in text.splitlines() if line.strip()]
    return "\n".join(lines[:6])[:600]


def tests_in(suite):
    for spec in suite.get("specs", []):
        for test in spec.get("tests", []):
            yield spec.get("title", "?"), test
    for child in suite.get("suites", []):
        yield from tests_in(child)


def entry(name, test, out, secrets):
    results = test.get("results") or []
    last = results[-1] if results else {}
    notes = list(test.get("annotations", [])) + list(last.get("annotations", []))
    youtube = next((n.get("description", "") for n in notes if n.get("type") == "youtube"), None)
    status = test.get("status")
    errors = last.get("errors") or ([last["error"]] if last.get("error") else [])
    reason = clean("\n".join(e.get("message", "") for e in errors), secrets)
    if status == "expected" and results:
        outcome, reason = PASSED, ""
    elif status == "flaky":
        outcome, reason = RETRIED, ""
    elif youtube is not None:
        outcome, reason = NOT_CHECKED, clean("YouTube: " + youtube, secrets)
    else:
        outcome = FAILED
        reason = reason or "did not run"
    screenshot = None
    for attachment in last.get("attachments", []):
        if attachment.get("name") == "screenshot" and attachment.get("path"):
            screenshot = attachment["path"].removeprefix("/results/")
    if screenshot and not (out / screenshot).is_file():
        screenshot = None
    return {"name": name, "project": test.get("projectName", ""), "status": outcome,
            "reason": reason, "screenshot": screenshot}


def from_report(out, exit_code, secrets):
    try:
        report = json.loads((out / "report.json").read_text())
    except (OSError, ValueError):
        why = "the run hit its 20 minute limit" if exit_code == 124 else f"the test container ended with code {exit_code}"
        return [failure("No result from the tests", why + "; see tests.log")]
    tests = [entry(name, test, out, secrets) for suite in report.get("suites", []) for name, test in tests_in(suite)]
    for error in report.get("errors", []):
        tests.append(failure("The test run", clean(error.get("message", ""), secrets)))
    if not tests:
        tests.append(failure("No test ran", f"the report is empty (code {exit_code})"))
    elif exit_code != 0 and all(t["status"] in (PASSED, RETRIED) for t in tests):
        tests.append(failure("The test run", f"ended with code {exit_code} although no test failed"))
    return tests


def failure(name, reason):
    return {"name": name, "project": "", "status": FAILED, "reason": reason, "screenshot": None}


def summary(result):
    tests = result["tests"]
    counts = ", ".join(f"{sum(t['status'] == s for t in tests)} {s}" for s in (PASSED, RETRIED, FAILED, NOT_CHECKED))
    lines = [f"e2e {result['version']} ({result['commit'][:7]}) {result['start']} to {result['end']}: {counts}"]
    for test in tests:
        if test["status"] != PASSED:
            first = test["reason"].splitlines()[0] if test["reason"] else ""
            lines.append(f"  {test['status'].upper()} [{test['project']}] {test['name']}: {first}")
    return "\n".join(lines)


def session_secrets(path):
    if not path:
        return []
    try:
        return [c["value"] for c in json.loads(Path(path).read_text())["cookies"]]
    except (OSError, ValueError, KeyError, TypeError):
        return []


def main(argv=None):
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", required=True)
    parser.add_argument("--commit", required=True)
    parser.add_argument("--version", default="")
    parser.add_argument("--start", required=True)
    parser.add_argument("--session")
    parser.add_argument("--exit-code", type=int, default=0)
    parser.add_argument("--failure", nargs=2, metavar=("NAME", "REASON"))
    args = parser.parse_args(argv)
    out = Path(args.out)
    tests = [failure(*args.failure)] if args.failure else from_report(out, args.exit_code, session_secrets(args.session))
    result = {"version": args.version, "commit": args.commit, "start": args.start,
              "end": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "tests": tests}
    (out / "result.json").write_text(json.dumps(result, indent=1) + "\n")
    # The raw report holds more than result.json does; it is only needed to build it
    (out / "report.json").unlink(missing_ok=True)
    text = summary(result)
    (out / "summary.txt").write_text(text + "\n")
    print(text)


if __name__ == "__main__":
    main()
