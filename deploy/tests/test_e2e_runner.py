"""run-e2e.sh's own decisions, with fake curl and docker. Linux only, like the runner."""

import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path

DEPLOY = Path(__file__).resolve().parents[1]
COMMIT = "abc1234def5678900000000000000000000000aa"

FAKE_CURL = r'''
import json, os, sys
args = sys.argv[1:]
url = args[-1]
world = json.load(open(os.environ["FAKE_WORLD"]))
path = "/" + url.split("/", 3)[3]
with open(world["log"], "a") as log:
    log.write("curl " + " ".join(args) + "\n")
if path == "/version.json" and world.get("gone"):
    sys.exit(7)  # connection refused
elif path == "/version.json":
    print(json.dumps({"version": "9.9.9", "build": world["build"]}))
elif path == "/api/auth/status":
    if world.get("restarting", 0) > 0:
        world["restarting"] -= 1
        json.dump(world, open(os.environ["FAKE_WORLD"], "w"))
        print(502, end="")
    else:
        print(world.get("backend", 200), end="")
elif path == "/manifest.webmanifest":
    print(json.dumps({"name": world.get("name", "StaveCast Dev")}))
else:
    sent = sys.stdin.buffer.read()
    status, body = 204, ""
    if path.startswith("/api/dev-tests/"):
        with open(world["log"] + ".uploads", "a") as uploads:
            uploads.write(json.dumps({"path": path, "body": sent.decode("latin-1")}) + "\n")
    if path == "/api/dev-tests/runs":
        status, body = world.get("upload", 201), json.dumps({"id": "20260101T000000000Z-0000abcd"})
    if path == "/api/auth/login":
        status = world.get("login", 200)
        body = json.dumps({"isAdmin": world.get("admin", False), "passwordChangeRequired": False})
        jar = args[args.index("-c") + 1]
        world["logins"] = world.get("logins", 0) + 1
        json.dump(world, open(os.environ["FAKE_WORLD"], "w"))
        cookie = "SECRETCOOKIE" if world["logins"] == 1 else f"SECRETCOOKIE-{world['logins']}"
        open(jar, "w").write(f"#HttpOnly_dev\tFALSE\t/\tFALSE\t0\tsid\t{cookie}\n")
    if path == "/api/auth/logout":
        # Which session this call ends, kept apart from the log so the log can be checked for cookies
        with open(world["log"] + ".logouts", "a") as ended:
            ended.write(open(args[args.index("-b") + 1]).read().split()[-1] + "\n")
    if path == "/api/auth/password":
        status = world.get("change", 204)
    open(args[args.index("-o") + 1], "w").write(body)
    print(status, end="")
'''

FAKE_DOCKER = r'''
import json, os, sys
args = sys.argv[1:]
world = json.load(open(os.environ["FAKE_WORLD"]))
with open(world["log"], "a") as log:
    log.write("docker " + " ".join(args) + "\n")
if args[0] == "run":
    out = [a.split(":")[0] for a in args if a.endswith(":/results")][0]
    if world.get("escape"):
        # A container pointing its report at a file of the server user's
        os.symlink(world["escape"], os.path.join(out, "report.json"))
    elif world.get("report") is not None:
        open(os.path.join(out, "report.json"), "w").write(json.dumps(world["report"]))
    for name, text in world.get("shots", {}).items():
        open(os.path.join(out, name), "w").write(text)
    session = [a.split(":")[0] for a in args if a.endswith(":/session/session.json:ro")][0]
    held = json.load(open(session))
    for cookie in held["cookies"] + held["spare"]:
        print("request headers: cookie: sid=" + cookie["value"])
    if world.get("restart_at_end"):
        world["restarting"] = 1
        json.dump(world, open(os.environ["FAKE_WORLD"], "w"))
    if world.get("frontend_gone"):
        world["gone"] = True
        json.dump(world, open(os.environ["FAKE_WORLD"], "w"))
    if world.get("redeploy"):
        world["build"] = "fffffff"
        json.dump(world, open(os.environ["FAKE_WORLD"], "w"))
    sys.exit(world.get("exit", 0))
'''


def report(status="expected", annotations=(), message=""):
    result = {"errors": [{"message": message}] if message else [], "annotations": [], "attachments": []}
    test = {"status": status, "projectName": "playback", "annotations": list(annotations), "results": [result]}
    return {"errors": [], "suites": [{"specs": [{"title": "a video plays", "tests": [test]}]}]}


@unittest.skipUnless(sys.platform.startswith("linux") and shutil.which("flock"), "needs Linux")
class RunnerTest(unittest.TestCase):
    def setUp(self):
        self.root = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.root)
        bin_dir = self.root / "bin"
        bin_dir.mkdir()
        for name, code in (("curl", FAKE_CURL), ("docker", FAKE_DOCKER)):
            (bin_dir / name).write_text(f"#!{sys.executable}\n{code}")
            (bin_dir / name).chmod(0o755)
        (self.root / "dev/.git").mkdir(parents=True)
        # The runner runs from the Dev checkout, as the timer does
        (self.root / "dev/deploy").mkdir()
        for name in ("run-e2e.sh", "e2e-result.py"):
            shutil.copy(DEPLOY / name, self.root / "dev/deploy" / name)
        self.runner = self.root / "dev/deploy/run-e2e.sh"
        (self.root / "dev/.git/chrupipe-deployed-commit").write_text(COMMIT + "\n")
        config = self.root / "config/chrupipe-e2e"
        config.mkdir(parents=True)
        (config / "env").write_text("E2E_URL=http://dev:3001\nE2E_USERNAME=Tests\nE2E_PASSWORD=SECRETPASS\n")
        self.state = self.root / "state/chrupipe-e2e"
        self.world_file = self.root / "world.json"
        self.log = self.root / "log"
        self.world(build=COMMIT[:7], report=report())
        self.env = dict(os.environ, PATH=f"{bin_dir}:{os.environ['PATH']}", FAKE_WORLD=str(self.world_file),
                        XDG_CONFIG_HOME=str(self.root / "config"), XDG_STATE_HOME=str(self.root / "state"),
                        CHRUPIPE_E2E_DEV_DIR=str(self.root / "dev"), CHRUPIPE_E2E_WAIT_SECONDS="0",
                        CHRUPIPE_E2E_CLOCK="2026-03-01 12:00")

    def world(self, **values):
        values["log"] = str(self.log)
        self.world_file.write_text(json.dumps(values))

    def run_runner(self, *args):
        return subprocess.run(["bash", str(self.runner), *args], env=self.env,
                              capture_output=True, text=True, timeout=60)

    def calls(self):
        return self.log.read_text() if self.log.exists() else ""

    def results(self):
        return [json.loads(p.read_text()) for p in sorted(self.state.glob("*/result.json"))]

    def statuses(self):
        return [t["status"] for r in self.results() for t in r["tests"]]

    def uploads(self):
        file = Path(str(self.log) + ".uploads")
        return [json.loads(line) for line in file.read_text().splitlines()] if file.exists() else []

    def failed_with_shots(self, *paths):
        found = report("unexpected")
        one = found["suites"][0]["specs"][0]
        found["suites"][0]["specs"] = [dict(one, tests=[dict(one["tests"][0], results=[
            {"errors": [], "annotations": [], "attachments": [{"name": "screenshot", "path": f"/results/{path}"}]}])])
            for path in paths]
        return found

    def test_posts_the_result_and_each_screenshot_before_signing_out(self):
        self.world(build=COMMIT[:7], report=self.failed_with_shots("one.jpg", "gone.jpg", "two.jpg"),
                   shots={"one.jpg": "ONE", "two.jpg": "TWO"}, exit=1)
        done = self.run_runner()
        self.assertEqual(done.returncode, 0, done.stderr)
        run, *shots = self.uploads()
        self.assertEqual(run["path"], "/api/dev-tests/runs")
        self.assertEqual([t["screenshot"] for t in json.loads(run["body"])["tests"]], [0, None, 1])
        self.assertNotIn("SECRET", run["body"])
        base = "/api/dev-tests/runs/20260101T000000000Z-0000abcd/screenshots/"
        self.assertEqual([(s["path"], s["body"]) for s in shots], [(base + "0", "ONE"), (base + "1", "TWO")])
        calls = self.calls()
        self.assertIn("Content-Type: image/jpeg", calls)
        self.assertLess(calls.rindex("/api/dev-tests/"), calls.index("/api/auth/logout"))
        # The files on the server stay as they were
        self.assertIn("one.jpg", self.results()[0]["tests"][0]["screenshot"])

    def test_at_most_ten_screenshots_and_none_from_outside(self):
        paths = [f"{n}.jpg" for n in range(12)]
        self.world(build=COMMIT[:7], report=self.failed_with_shots("../result.json", *paths),
                   shots={path: path for path in paths}, exit=1)
        self.run_runner()
        self.assertEqual([s["body"] for s in self.uploads()[1:]], paths[:10])

    def test_a_failed_upload_says_so_and_nothing_else(self):
        self.world(build=COMMIT[:7], report=report(), upload=404)
        done = self.run_runner()
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertIn("Upload to Dev failed (HTTP 404).", done.stdout)
        self.assertEqual(self.statuses(), ["passed"])
        self.assertIn("/api/auth/logout", self.calls())

    def test_another_checkout_uploads_only_when_asked(self):
        self.runner = DEPLOY / "run-e2e.sh"
        self.run_runner("--now")
        self.assertEqual(self.uploads(), [])
        time.sleep(1)  # run folders are named by the second
        self.run_runner("--now", "--full", "--upload")
        self.assertEqual([u["path"] for u in self.uploads()], ["/api/dev-tests/runs"])
        self.assertEqual(json.loads(self.uploads()[0]["body"])["set"], "full")

    def test_full_needs_now(self):
        for args in (("--full",), ("--setup", "--full"), ("--now", "--setup")):
            self.assertNotEqual(self.run_runner(*args).returncode, 0, args)
        self.assertEqual(self.calls(), "")

    def test_a_run_that_could_not_test_is_posted_when_signed_in(self):
        self.world(build=COMMIT[:7], report=report(), admin=True)
        self.run_runner()
        self.assertIn("Refused: profile", self.uploads()[0]["body"])

    def at(self, clock):
        self.env["CHRUPIPE_E2E_CLOCK"] = clock

    def sets(self):
        return [r["set"] for r in self.results()]

    def test_full_run_once_a_night(self):
        self.at("2026-03-01 04:00")
        self.run_runner()  # Dev was updated: the short run comes first
        self.assertEqual(self.sets(), ["short"])
        time.sleep(1)  # run folders are named by the second
        done = self.run_runner()
        self.assertEqual(self.sets(), ["short", "full"])
        self.assertIn("e2e full", done.stdout)
        self.assertIn("-e E2E_SET=full", self.calls())
        self.assertEqual((self.state / "last-full").read_text().strip(), "2026-03-01")
        self.log.unlink()
        self.run_runner()
        self.assertEqual(self.calls(), "")
        self.at("2026-03-02 05:59")
        self.run_runner()
        self.assertIn("-e E2E_SET=full", self.calls())

    def test_full_run_is_not_due_outside_the_night(self):
        (self.state).mkdir(parents=True, exist_ok=True)
        (self.state / "last-tested").write_text(COMMIT + "\n")
        for clock in ("2026-03-01 02:59", "2026-03-01 06:00", "2026-03-01 15:00"):
            self.at(clock)
            self.run_runner()
        self.assertEqual(self.calls(), "")

    def test_a_thrown_away_full_run_is_tried_again(self):
        (self.state).mkdir(parents=True, exist_ok=True)
        (self.state / "last-tested").write_text(COMMIT + "\n")
        self.at("2026-03-01 04:00")
        self.world(build=COMMIT[:7], report=report(), redeploy=True)
        self.run_runner()
        self.assertFalse((self.state / "last-full").exists())
        self.world(build=COMMIT[:7], report=report())
        self.run_runner()
        self.assertEqual(self.sets(), ["full"])

    def test_now_full_from_another_checkout_writes_no_last_full(self):
        self.runner = DEPLOY / "run-e2e.sh"
        self.run_runner("--now", "--full")
        self.assertEqual(self.sets(), ["full"])
        self.assertFalse((self.state / "last-full").exists())

    def test_runs_once_per_deployed_commit(self):
        done = self.run_runner()
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual(self.statuses(), ["passed"])
        self.assertIn("1 passed", done.stdout)
        self.assertIn("/api/auth/logout", self.calls())
        self.log.unlink()
        self.assertEqual(self.run_runner().returncode, 0)
        self.assertEqual(self.calls(), "")
        self.run_runner("--now")
        self.assertIn("docker run", self.calls())

    def test_a_run_from_another_checkout_does_not_mark_the_commit_tested(self):
        self.runner = DEPLOY / "run-e2e.sh"
        self.run_runner("--now")
        self.assertEqual(self.statuses(), ["passed"])
        self.assertFalse((self.state / "last-tested").exists())

    def test_secrets_stay_off_command_lines_and_results(self):
        self.world(build=COMMIT[:7], report=report("unexpected", message="cookie SECRETCOOKIE refused"), exit=1)
        done = self.run_runner()
        self.assertEqual(done.returncode, 0, done.stderr)
        everything = self.calls() + done.stdout + done.stderr + "".join(json.dumps(r) for r in self.results())
        self.assertNotIn("SECRETPASS", everything)
        self.assertNotIn("SECRETCOOKIE", everything)
        self.assertNotIn("config/chrupipe-e2e/env:", self.calls())

    def test_the_second_session_is_ended_and_its_cookie_never_kept(self):
        self.world(build=COMMIT[:7], report=report("unexpected", message="SECRETCOOKIE-2 and SECRETCOOKIE refused"), exit=1)
        done = self.run_runner()
        self.assertEqual(done.returncode, 0, done.stderr)
        ended = Path(str(self.log) + ".logouts").read_text().split()
        self.assertEqual(sorted(ended), ["SECRETCOOKIE", "SECRETCOOKIE-2"])
        logs = "".join(p.read_text() for p in self.state.glob("*/tests.log"))
        self.assertIn("sid=[redacted]", logs)
        results = "".join(json.dumps(r) for r in self.results())
        uploaded = "".join(u["body"] for u in self.uploads())
        self.assertIn("refused", results)
        self.assertIn("refused", uploaded)
        for kept in (logs, results, uploaded, done.stdout, done.stderr, self.calls()):
            self.assertNotIn("SECRETCOOKIE", kept)

    def test_youtube_refusal_is_not_checked(self):
        note = [{"type": "youtube", "description": "cooling down"}]
        self.world(build=COMMIT[:7], report=report("unexpected", note), exit=1)
        self.run_runner()
        self.assertEqual(self.statuses(), ["not checked"])

    def test_passed_on_retry(self):
        self.world(build=COMMIT[:7], report=report("flaky"))
        self.run_runner()
        self.assertEqual(self.statuses(), ["passed on retry"])

    def test_no_result_is_a_failure(self):
        self.world(build=COMMIT[:7], report=None, exit=137)
        done = self.run_runner()
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual(self.statuses(), ["failed"])

    def test_changed_build_is_thrown_away_and_tested_next_time(self):
        self.world(build=COMMIT[:7], report=report(), redeploy=True)
        done = self.run_runner()
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual(self.results(), [])
        self.assertFalse((self.state / "last-tested").exists())

    def test_a_refused_connection_at_the_end_does_not_stop_the_script(self):
        self.world(build=COMMIT[:7], report=report(), frontend_gone=True)
        done = self.run_runner()
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertIn("thrown away", done.stdout)
        self.assertEqual(list(self.state.glob("2*Z-*")), [])

    def test_dev_that_does_not_come_up_is_a_failure(self):
        self.world(build="0000000")
        self.run_runner()
        self.assertEqual(self.results()[0]["tests"][0]["name"], "Dev did not come up")
        self.assertNotIn("/api/auth/login", self.calls())

    def test_refuses_admin(self):
        self.world(build=COMMIT[:7], admin=True)
        self.run_runner()
        self.assertEqual(self.statuses(), ["failed"])
        self.assertNotIn("docker run", self.calls())
        self.assertIn("/api/auth/logout", self.calls())

    def test_refuses_a_site_that_is_not_dev(self):
        self.world(build=COMMIT[:7], name="StaveCast")
        self.run_runner()
        self.assertEqual(self.statuses(), ["failed"])
        self.assertNotIn("/api/auth/login", self.calls())

    def test_wrong_password_is_not_tried_again(self):
        self.world(build=COMMIT[:7], login=401)
        self.run_runner()
        self.log.unlink()
        self.assertNotEqual(self.run_runner("--now").returncode, 0)
        self.assertNotIn("/api/auth/login", self.calls())

    def setup_profile(self, typed="Tests\nTemporary-Pass-1\n"):
        env = dict(self.env, CHRUPIPE_E2E_URL="http://dev:3001")
        return subprocess.run(["bash", str(self.runner), "--setup"], env=env, input=typed,
                              capture_output=True, text=True, timeout=60)

    def test_setup_stores_a_new_password_only_the_owner_can_read(self):
        done = self.setup_profile()
        self.assertEqual(done.returncode, 0, done.stderr)
        saved = self.root / "config/chrupipe-e2e/env"
        self.assertEqual(saved.stat().st_mode & 0o777, 0o600)
        password = saved.read_text().split("E2E_PASSWORD=")[1].strip()
        self.assertGreater(len(password), 30)
        self.assertNotIn(password, self.calls() + done.stdout + done.stderr)
        self.assertNotIn("Temporary-Pass-1", self.calls() + done.stdout + done.stderr)

    def test_setup_refuses_admin(self):
        self.world(build=COMMIT[:7], admin=True)
        done = self.setup_profile()
        self.assertNotEqual(done.returncode, 0)
        self.assertNotIn("/api/auth/password", self.calls())
        self.assertIn("SECRETPASS", (self.root / "config/chrupipe-e2e/env").read_text())

    def test_waits_for_the_backend_not_only_the_frontend(self):
        self.world(build=COMMIT[:7], backend=502)
        self.run_runner()
        self.assertEqual(self.results()[0]["tests"][0]["name"], "Dev did not come up")
        self.assertNotIn("/api/auth/login", self.calls())

    def test_log_holds_no_cookie(self):
        self.run_runner()
        log = next(self.state.glob("*/tests.log")).read_text()
        self.assertIn("[redacted]", log)
        self.assertNotIn("SECRETCOOKIE", log)

    def test_a_linked_report_is_not_followed(self):
        other = self.root / "other"
        other.write_text(json.dumps(report()))
        self.world(build=COMMIT[:7], escape=str(other))
        self.run_runner()
        self.assertEqual(self.statuses(), ["failed"])
        self.assertEqual(json.loads(other.read_text()), report())

    def test_a_screenshot_outside_the_folder_is_dropped(self):
        for path in ("/results/../result.json", "/etc/hostname", "/results/link.png"):
            found = report("unexpected")
            found["suites"][0]["specs"][0]["tests"][0]["results"][0]["attachments"] = [{"name": "screenshot", "path": path}]
            self.world(build=COMMIT[:7], report=found, exit=1)
            self.run_runner("--now")
            run = sorted(self.state.glob("*/result.json"))[-1]
            (run.parent / "files/link.png").unlink(missing_ok=True)
            self.assertIsNone(json.loads(run.read_text())["tests"][0]["screenshot"], path)

    def test_known_failure_is_counted_apart(self):
        found = report()
        found["suites"][0]["specs"][0]["tests"][0]["results"][0]["annotations"] = [{"type": "known failure", "description": "#237"}]
        self.world(build=COMMIT[:7], report=found)
        done = self.run_runner()
        self.assertEqual(self.statuses(), ["known failure"])
        self.assertIn("0 passed, 0 passed on retry, 0 failed, 0 not checked, 1 known failure", done.stdout)

    def test_a_stale_mark_is_reported(self):
        found = report()
        found["suites"][0]["specs"][0]["tests"][0]["results"][0]["annotations"] = [{"type": "stale mark", "description": "remove it"}]
        self.world(build=COMMIT[:7], report=found)
        done = self.run_runner()
        self.assertEqual(self.statuses(), ["passed"])
        self.assertIn("remove it", done.stdout)

    def test_retry_keeps_the_first_reason(self):
        found = report("flaky")
        results = found["suites"][0]["specs"][0]["tests"][0]["results"]
        results.insert(0, {"errors": [{"message": "first try broke"}]})
        self.world(build=COMMIT[:7], report=found)
        self.run_runner()
        self.assertEqual(self.results()[0]["tests"][0]["reason"], "first try broke")

    def test_a_retry_keeps_the_first_attempts_notes(self):
        found = report("flaky")
        results = found["suites"][0]["specs"][0]["tests"][0]["results"]
        results.insert(0, {"errors": [{"message": "first try broke"}],
                           "annotations": [{"type": "note", "description": "play() refused: NotAllowedError"}]})
        self.world(build=COMMIT[:7], report=found)
        self.run_runner()
        self.assertIn("NotAllowedError", self.results()[0]["tests"][0]["reason"])

    def test_setup_keeps_the_new_password_when_the_reply_is_lost(self):
        self.world(build=COMMIT[:7], change="000")
        done = self.setup_profile()
        self.assertNotEqual(done.returncode, 0)
        self.assertIn("env.new", done.stderr)
        self.assertTrue((self.root / "config/chrupipe-e2e/env.new").exists())

    def test_a_backend_restart_at_the_end_keeps_the_result(self):
        self.env["CHRUPIPE_E2E_WAIT_SECONDS"] = "10"
        self.world(build=COMMIT[:7], report=report(), restart_at_end=True)
        done = self.run_runner()
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual(self.statuses(), ["passed"])

    def test_known_failure_keeps_the_first_attempts_reason(self):
        found = report("flaky")
        results = found["suites"][0]["specs"][0]["tests"][0]["results"]
        results[0]["annotations"] = [{"type": "known failure", "description": "#242"}]
        results.insert(0, {"errors": [{"message": "first try broke"}]})
        self.world(build=COMMIT[:7], report=found)
        self.run_runner()
        self.assertEqual(self.statuses(), ["known failure"])
        self.assertIn("first try broke", self.results()[0]["tests"][0]["reason"])

    def test_keeps_ten_runs(self):
        for n in range(12):
            (self.state / f"20200101T0000{n:02d}Z-aaaaaaa").mkdir(parents=True, exist_ok=True)
        self.run_runner()
        self.assertEqual(len(list(self.state.glob("2*Z-*"))), 10)


if __name__ == "__main__":
    unittest.main()
