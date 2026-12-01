"""Tests for deploy/chrupipe-webhook.py.

Run: python3 -m unittest discover -s deploy/tests
"""

import hashlib
import hmac
import importlib.util
import json
import os
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from http.server import HTTPServer
from pathlib import Path

_path = Path(__file__).resolve().parent.parent / "chrupipe-webhook.py"
_spec = importlib.util.spec_from_file_location("chrupipe_webhook", _path)
wh = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(wh)

SECRET = b"0123456789abcdef0123456789abcdef"
CONFIG = {
    "repository": "TuyauEtanche/ChruPipe",
    "branches": {"main": "chrupipe-dev-autoupdate", "stable": "chrupipe-autoupdate"},
}
REPO = {"full_name": "TuyauEtanche/ChruPipe"}


def sign(body, secret=SECRET):
    return "sha256=" + hmac.new(secret, body, hashlib.sha256).hexdigest()


def run(branch, action="completed", repo=REPO):
    return {"action": action, "repository": repo, "workflow_run": {"head_branch": branch}}


def push(ref, deleted=False, repo=REPO):
    return {"ref": ref, "deleted": deleted, "repository": repo}


class SignatureTest(unittest.TestCase):
    def test_accepts_githubs_signature(self):
        self.assertTrue(wh.signature_ok(SECRET, b"{}", sign(b"{}")))

    def test_rejects_wrong_missing_or_other_secret(self):
        self.assertFalse(wh.signature_ok(SECRET, b"{}", sign(b"{ }")))
        self.assertFalse(wh.signature_ok(SECRET, b"{}", None))
        self.assertFalse(wh.signature_ok(SECRET, b"{}", ""))
        self.assertFalse(wh.signature_ok(SECRET, b"{}", sign(b"{}", b"x" * 32)))
        # The old SHA-1 header format isn't accepted
        self.assertFalse(wh.signature_ok(SECRET, b"{}", "sha1=" + "0" * 40))

    def test_no_secret_rejects_everything(self):
        self.assertFalse(wh.signature_ok(b"", b"{}", sign(b"{}", b"")))


class DecideTest(unittest.TestCase):
    def test_finished_checks_on_main_start_dev(self):
        self.assertEqual(wh.decide(CONFIG, "workflow_run", run("main"))[0], "chrupipe-dev-autoupdate")

    def test_started_checks_are_ignored(self):
        for action in ("requested", "in_progress"):
            self.assertIsNone(wh.decide(CONFIG, "workflow_run", run("main", action))[0])

    def test_push_to_stable_starts_production(self):
        # A promote is a push to stable whose checks already passed on main
        self.assertEqual(wh.decide(CONFIG, "push", push("refs/heads/stable"))[0], "chrupipe-autoupdate")

    def test_other_branches_tags_and_deletes_are_ignored(self):
        self.assertIsNone(wh.decide(CONFIG, "push", push("refs/heads/feature/x"))[0])
        self.assertIsNone(wh.decide(CONFIG, "push", push("refs/tags/v2.13.3"))[0])
        self.assertIsNone(wh.decide(CONFIG, "push", push("refs/heads/main", deleted=True))[0])
        self.assertIsNone(wh.decide(CONFIG, "workflow_run", run("screenshots"))[0])

    def test_other_repositories_are_ignored(self):
        other = {"full_name": "someone/ChruPipe"}
        self.assertIsNone(wh.decide(CONFIG, "push", push("refs/heads/main", repo=other))[0])
        self.assertIsNone(wh.decide(CONFIG, "workflow_run", run("main", repo=other))[0])

    def test_repository_name_is_case_insensitive(self):
        repo = {"full_name": "tuyauetanche/chrupipe"}
        self.assertEqual(wh.decide(CONFIG, "workflow_run", run("main", repo=repo))[0], "chrupipe-dev-autoupdate")

    def test_other_events_are_ignored(self):
        self.assertIsNone(wh.decide(CONFIG, "ping", {"zen": "hi"})[0])
        self.assertIsNone(wh.decide(CONFIG, "issues", {"repository": REPO})[0])
        self.assertIsNone(wh.decide(CONFIG, "check_run", {"repository": REPO})[0])


class ServerTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        config = dict(CONFIG, trigger_dir=self.tmp.name)
        self.server = HTTPServer(("127.0.0.1", 0), wh.make_handler(config, SECRET))
        self.url = f"http://127.0.0.1:{self.server.server_port}/hooks/github"
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.tmp.cleanup()

    def post(self, event, payload, signature=None, raw=None):
        body = raw if raw is not None else json.dumps(payload).encode()
        req = urllib.request.Request(self.url, data=body, method="POST", headers={
            "Content-Type": "application/json",
            "X-GitHub-Event": event,
            "X-Hub-Signature-256": signature if signature is not None else sign(body),
        })
        try:
            with urllib.request.urlopen(req, timeout=5) as r:
                return r.status
        except urllib.error.HTTPError as e:
            return e.code

    def triggered(self):
        return sorted(os.listdir(self.tmp.name))

    def test_signed_event_touches_the_trigger_file(self):
        self.assertEqual(self.post("workflow_run", run("main")), 202)
        self.assertEqual(self.triggered(), ["chrupipe-dev-autoupdate"])
        self.assertEqual(self.post("push", push("refs/heads/stable")), 202)
        self.assertEqual(self.triggered(), ["chrupipe-autoupdate", "chrupipe-dev-autoupdate"])

    def test_bad_signature_is_refused_and_starts_nothing(self):
        self.assertEqual(self.post("workflow_run", run("main"), signature="sha256=" + "0" * 64), 401)
        self.assertEqual(self.post("workflow_run", run("main"), signature=""), 401)
        self.assertEqual(self.triggered(), [])

    def test_ping_and_ignored_events_answer_200(self):
        self.assertEqual(self.post("ping", {"zen": "Keep it simple."}), 200)
        self.assertEqual(self.post("push", push("refs/heads/feature/x")), 200)
        self.assertEqual(self.triggered(), [])

    def test_signed_garbage_is_a_bad_request(self):
        self.assertEqual(self.post("push", None, raw=b"not json"), 400)
        self.assertEqual(self.post("push", None, raw=b"[1, 2]"), 400)

    def test_get_is_not_allowed(self):
        with self.assertRaises(urllib.error.HTTPError) as e:
            urllib.request.urlopen(self.url, timeout=5)
        self.assertEqual(e.exception.code, 405)

    def test_trigger_refuses_odd_unit_names(self):
        with self.assertRaises(ValueError):
            wh.trigger(self.tmp.name, "../etc/passwd")


class SecretTest(unittest.TestCase):
    def test_reads_systemd_credential_and_strips_newline(self):
        with tempfile.TemporaryDirectory() as d:
            Path(d, "secret").write_bytes(SECRET + b"\n")
            old = os.environ.get("CREDENTIALS_DIRECTORY")
            os.environ["CREDENTIALS_DIRECTORY"] = d
            try:
                self.assertEqual(wh.load_secret(None), SECRET)
            finally:
                if old is None:
                    del os.environ["CREDENTIALS_DIRECTORY"]
                else:
                    os.environ["CREDENTIALS_DIRECTORY"] = old

    def test_short_secret_is_refused(self):
        with tempfile.NamedTemporaryFile() as f:
            f.write(b"short\n"); f.flush()
            with self.assertRaises(SystemExit):
                wh.load_secret(f.name)


if __name__ == "__main__":
    unittest.main()
