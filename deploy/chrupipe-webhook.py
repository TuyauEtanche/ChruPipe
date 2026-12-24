#!/usr/bin/env python3
"""
chrupipe-webhook.py

Starts the auto-update right away when GitHub says something changed, instead
of waiting for the next run of the 5-minute timer (which stays as a backup).

GitHub sends a signed POST to this listener for:
  - "push" to a watched branch (e.g. stable after a promote), and
  - "workflow_run" completed (the checks on main or stable finished).
The listener checks the signature (HMAC-SHA256 with the shared secret), then
touches /run/chrupipe-webhook/<update unit name>. A systemd .path unit watches
that file and starts the matching chrupipe*-autoupdate.service. The listener
needs no rights beyond writing that file: it never runs git, docker or
systemctl itself, and the update script still decides whether to deploy (only
commits whose checks all passed).

Set up by deploy/install-webhook.sh. Only Python's standard library is used.

Config (JSON, written by the installer):
  {"listen": "127.0.0.1", "port": 9095,
   "repository": "TuyauEtanche/ChruPipe",
   "branches": {"main": "chrupipe-dev-autoupdate", "stable": "chrupipe-autoupdate"},
   "trigger_dir": "/run/chrupipe-webhook"}
The secret is read from $CREDENTIALS_DIRECTORY/secret (systemd LoadCredential)
or from the file named by --secret-file.
"""

import argparse
import hashlib
import hmac
import json
import os
import re
import sys
import time
from http.server import BaseHTTPRequestHandler, HTTPServer

MAX_BODY = 5 * 1024 * 1024  # GitHub payloads are far smaller
UNIT_NAME = re.compile(r"^[A-Za-z0-9_-]+$")


def log(msg):
    print(msg, file=sys.stderr, flush=True)


def signature_ok(secret, body, header):
    """True if header is GitHub's X-Hub-Signature-256 for body."""
    if not secret or not header or not header.startswith("sha256="):
        return False
    expected = "sha256=" + hmac.new(secret, body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected.encode(), header.encode())


def branch_for(event, payload):
    """The branch an event is about, or None if it shouldn't start an update."""
    if event == "push":
        ref = payload.get("ref") or ""
        if payload.get("deleted") or not ref.startswith("refs/heads/"):
            return None
        return ref[len("refs/heads/"):]
    if event == "workflow_run":
        if payload.get("action") != "completed":
            return None
        return (payload.get("workflow_run") or {}).get("head_branch")
    return None


def decide(config, event, payload):
    """Returns (unit to start or None, reason for the log)."""
    if event == "ping":
        return None, "ping"
    repo = ((payload.get("repository") or {}).get("full_name") or "")
    want = config.get("repository") or ""
    if want and repo.lower() != want.lower():
        return None, f"ignored: repository {repo!r}"
    branch = branch_for(event, payload)
    if branch is None:
        return None, f"ignored: {event} {payload.get('action') or ''}".rstrip()
    unit = (config.get("branches") or {}).get(branch)
    if not unit:
        return None, f"ignored: branch {branch!r} isn't deployed here"
    return unit, f"{event} on {branch}"


def trigger(trigger_dir, unit):
    if not UNIT_NAME.match(unit):
        raise ValueError(f"bad unit name {unit!r}")
    path = os.path.join(trigger_dir, unit)
    with open(path, "w") as f:  # the .path unit reacts to the write
        f.write(f"{int(time.time())}\n")


def make_handler(config, secret):
    class Handler(BaseHTTPRequestHandler):
        server_version = "chrupipe-webhook"
        sys_version = ""
        timeout = 15  # seconds per connection

        def log_message(self, fmt, *args):
            pass  # one line per request is logged below instead

        def reply(self, code, text):
            body = (text + "\n").encode()
            self.send_response(code)
            self.send_header("Content-Type", "text/plain; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            self.reply(405, "POST only")

        def do_POST(self):
            try:
                length = int(self.headers.get("Content-Length") or "-1")
            except ValueError:
                length = -1
            if length < 0:
                return self.reply(411, "length required")
            if length > MAX_BODY:
                return self.reply(413, "too large")
            body = self.rfile.read(length)
            if not signature_ok(secret, body, self.headers.get("X-Hub-Signature-256")):
                log(f"rejected: bad signature from {self.client_address[0]}")
                return self.reply(401, "bad signature")
            event = self.headers.get("X-GitHub-Event") or ""
            try:
                payload = json.loads(body)
                if not isinstance(payload, dict):
                    raise ValueError
            except ValueError:
                return self.reply(400, "bad json")
            unit, reason = decide(config, event, payload)
            if unit is None:
                log(reason)
                return self.reply(200, reason)
            try:
                trigger(config["trigger_dir"], unit)
            except (OSError, ValueError) as e:
                log(f"{reason}: could not start {unit}: {e}")
                return self.reply(500, "could not start the update")
            log(f"{reason}: starting {unit}")
            self.reply(202, f"starting {unit}")

    return Handler


def load_secret(path):
    if not path:
        creds = os.environ.get("CREDENTIALS_DIRECTORY")
        path = os.path.join(creds, "secret") if creds else None
    if not path:
        raise SystemExit("No secret: use --secret-file or systemd LoadCredential=secret:...")
    with open(path, "rb") as f:
        secret = f.read().strip()
    if len(secret) < 20:
        raise SystemExit("The secret is too short (use at least 20 characters).")
    return secret


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[1])
    parser.add_argument("--config", default="/etc/chrupipe/webhook.json")
    parser.add_argument("--secret-file")
    args = parser.parse_args(argv)
    with open(args.config) as f:
        config = json.load(f)
    config.setdefault("trigger_dir", "/run/chrupipe-webhook")
    secret = load_secret(args.secret_file)
    host, port = config.get("listen", "127.0.0.1"), int(config.get("port", 9095))
    server = HTTPServer((host, port), make_handler(config, secret))
    branches = ", ".join(f"{b} -> {u}" for b, u in (config.get("branches") or {}).items())
    log(f"Listening on {host}:{port} for {config.get('repository') or 'any repo'}: {branches}")
    server.serve_forever()


if __name__ == "__main__":
    main()
