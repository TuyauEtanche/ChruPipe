"""Tests for deploy/maintenance-lock.py (Linux only; they skip elsewhere).

Run: python3 -m unittest discover -s deploy/tests -v

Layout
  * Most tests start the helper as a real process and watch the lock from outside
    with two independent competitors (a Python flock attempt and util-linux
    `flock -n`).
  * The "seam" tests (spawn failures, signals during startup, partial children)
    run the helper's run() in a fresh driver process of THIS file
    (`python3 -I test_maintenance_lock.py --driver <json>`), because run() needs
    a process with no other children. The driver injects the failures through
    the helper's Hooks object; the production command line has no such hooks.
"""

import errno
import importlib.util
import json
import os
import random
import shutil
import signal
import stat
import subprocess
import sys
import tempfile
import threading
import time
import unittest

try:
    import grp
    import pwd
except ImportError:  # Windows: the tests are skipped there
    grp = pwd = None

HERE = os.path.dirname(os.path.abspath(__file__))
DEPLOY = os.path.abspath(os.path.join(HERE, ".."))
HELPER = os.path.join(DEPLOY, "maintenance-lock.py")
THIS = os.path.abspath(__file__)
LINUX = sys.platform.startswith("linux")


def load_helper():
    spec = importlib.util.spec_from_file_location("maintenance_lock", HELPER)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


# A command the tests run (and that the seam uses for partial children).
# base.rel     : the command waits until this file exists, then exits 0
# base.ready   : written once the command is set up
# base.sigs    : one line per signal the command saw (modes record / exit_on_signal)
# modes (comma separated): record, exit_on_signal, ignore, closefd, grandchild,
#                          sleeper, exit, started
CHILD_PY = r"""
import os, signal, subprocess, sys, time
base, modes = sys.argv[1], sys.argv[2].split(",")
rel, ready, sigs = base + ".rel", base + ".ready", base + ".sigs"
def note(name):
    with open(sigs, "a") as f:
        f.write(name + "\n")
def handler_for(name):
    def h(signum, frame):
        note(name)
        if "exit_on_signal" in modes:
            os._exit(0)
    return h
for name in ("SIGHUP", "SIGTERM", "SIGINT"):
    sig = getattr(signal, name)
    if "record" in modes or "exit_on_signal" in modes:
        signal.signal(sig, handler_for(name))
    elif "ignore" in modes:
        signal.signal(sig, signal.SIG_IGN)
if "closefd" in modes:
    os.close(int(os.environ["MAINT_LOCK_FD"]))
if "sleeper" in modes:
    p = subprocess.Popen(["sleep", "30"])
    with open(base + ".sleeper", "w") as f:
        f.write(str(p.pid))
if "grandchild" in modes:
    pid = os.fork()
    if pid == 0:
        while not os.path.exists(rel):
            time.sleep(0.02)
        os._exit(0)
    with open(base + ".gc", "w") as f:
        f.write(str(pid))
if "started" in modes:
    open(base + ".started", "w").close()
open(ready, "w").close()
if "exit" in modes or "grandchild" in modes:
    os._exit(0)
while not os.path.exists(rel):
    time.sleep(0.02)
sys.exit(0)
"""

HOLDER_PY = r"""
import fcntl, os, sys, time
path, rel = sys.argv[1], sys.argv[2]
fd = os.open(path, os.O_WRONLY | os.O_APPEND)
fcntl.flock(fd, fcntl.LOCK_EX)
print("held", flush=True)
while not os.path.exists(rel):
    time.sleep(0.02)
"""


def child_command(base, modes):
    return [sys.executable, "-I", "-c", CHILD_PY, base, modes]


def alive(pid):
    """True if the process exists and is not a zombie."""
    try:
        with open("/proc/%d/stat" % pid) as f:
            data = f.read()
    except OSError:
        return False
    return data[data.rindex(")") + 2:].split()[0] != "Z"


def wait_until(predicate, timeout=10.0, step=0.02, what="condition"):
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        if predicate():
            return
        time.sleep(step)
    raise AssertionError("timed out waiting for " + what)


class Proc(object):
    """A process whose output is collected line by line."""

    def __init__(self, argv, **kwargs):
        self.p = subprocess.Popen(argv, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                  text=True, **kwargs)
        self.lines = []
        self._lock = threading.Lock()
        threading.Thread(target=self._read, daemon=True).start()

    def _read(self):
        for line in self.p.stdout:
            with self._lock:
                self.lines.append(line.rstrip("\n"))

    def output(self):
        with self._lock:
            return "\n".join(self.lines)

    def find(self, prefix):
        with self._lock:
            for line in self.lines:
                if line.startswith(prefix):
                    return line
        return None

    def wait_line(self, prefix, timeout=15.0):
        wait_until(lambda: self.find(prefix) is not None, timeout, what="output %r in:\n%s" % (prefix, self.output()))
        return self.find(prefix)

    def wait_exit(self, timeout=30.0):
        try:
            rc = self.p.wait(timeout)
        except subprocess.TimeoutExpired:
            raise AssertionError("process did not exit; output:\n" + self.output())
        time.sleep(0.3)  # let the reader drain the pipe
        return rc

    def running(self):
        return self.p.poll() is None


def pid_from(line, key="pid"):
    tokens = line.replace("=", " ").split()
    return int(tokens[tokens.index(key) + 1])


@unittest.skipUnless(LINUX, "maintenance-lock.py needs Linux (flock, /proc)")
class Base(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.mod = load_helper()
        cls.user = pwd.getpwuid(os.getuid()).pw_name
        cls.group = grp.getgrgid(os.getgid()).gr_name

    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="maintlock-")
        self.lock = os.path.join(self.tmp, "chrupipe-autoupdate.lock")
        self.make_lock(self.lock)
        self.procs = []
        self.pids = []
        self.bases = []

    def tearDown(self):
        for base in self.bases:  # let waiting commands finish
            try:
                open(base + ".rel", "w").close()
            except OSError:
                pass
        for pid in self.pids:
            try:
                os.kill(pid, signal.SIGKILL)
            except OSError:
                pass
        for proc in self.procs:
            if proc.running():
                proc.p.kill()
            try:
                proc.p.wait(5)
            except subprocess.TimeoutExpired:
                pass
            try:
                proc.p.stdout.close()
            except (OSError, ValueError):
                pass
        shutil.rmtree(self.tmp, ignore_errors=True)

    # -- builders
    def make_lock(self, path, content=b""):
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o644)
        os.write(fd, content)
        os.close(fd)
        os.chmod(path, 0o644)

    def base(self, tag="cmd"):
        base = os.path.join(self.tmp, tag)
        self.bases.append(base)
        return base

    def release(self, base):
        open(base + ".rel", "w").close()

    def expect_args(self, **over):
        args = {"--expect-owner": self.user, "--expect-group": self.group, "--expect-mode": "644"}
        args.update(over)
        out = []
        for k, v in args.items():
            if v is not None:
                out += [k, v]
        return out

    def helper(self, command, wait="30", lock=None, extra=None, **over):
        argv = [sys.executable, "-I", HELPER, "--lock", lock or self.lock, "--wait", wait]
        argv += self.expect_args(**over) + (extra or []) + ["--"] + list(command)
        proc = Proc(argv)
        self.procs.append(proc)
        return proc

    def cmd(self, tag="cmd", modes=""):
        return child_command(self.base(tag), modes or "none")

    def driver(self, spec):
        spec = dict(spec)
        spec.setdefault("lock", self.lock)
        spec.setdefault("work", self.tmp)
        spec.setdefault("owner", self.user)
        spec.setdefault("group", self.group)
        proc = Proc([sys.executable, "-I", THIS, "--driver", json.dumps(spec)])
        self.procs.append(proc)
        return proc

    # -- lock observation
    def probe_python(self):
        return subprocess.run([sys.executable, "-I", "-c", self.mod.PROBE_CODE, self.lock]).returncode

    def probe_flock(self):
        return subprocess.run(["flock", "-n", self.lock, "true"]).returncode

    def assertBlocked(self, msg=""):
        self.assertEqual(self.probe_python(), 10, "python competitor got the lock " + msg)
        self.assertEqual(self.probe_flock(), 1, "flock -n got the lock " + msg)

    def assertFree(self, msg=""):
        self.assertEqual(self.probe_python(), 0, "lock not free (python) " + msg)
        self.assertEqual(self.probe_flock(), 0, "lock not free (flock -n) " + msg)

    def wait_free(self, timeout=10.0):
        wait_until(lambda: self.probe_python() == 0, timeout, what="the lock to become free")

    def assertBlockedFor(self, seconds, msg=""):
        end = time.monotonic() + seconds
        while time.monotonic() < end:
            self.assertEqual(self.probe_python(), 10, "lock became free too early " + msg)
            time.sleep(0.05)

    def lock_state(self):
        st = os.stat(self.lock)
        return (st.st_dev, st.st_ino, st.st_uid, st.st_gid, st.st_mode, st.st_size, st.st_mtime_ns, st.st_nlink)

    def assertNoCompleted(self, proc):
        self.assertNotIn("MAINTENANCE_RESULT=COMPLETED", proc.output())

    def start_holder(self):
        rel = os.path.join(self.tmp, "holder.rel")
        proc = Proc([sys.executable, "-I", "-c", HOLDER_PY, self.lock, rel])
        self.procs.append(proc)
        proc.wait_line("held")
        self.bases.append(os.path.join(self.tmp, "holder"))
        return proc, rel


# ------------------------------------------------------------------ lock lifetime

class LockLifetimeTests(Base):
    def test_acquires_blocks_competitors_and_releases(self):
        self.assertFree("before")
        proc = self.helper(self.cmd("cmd", "none"))
        base = self.base("cmd")
        proc.wait_line("COMMAND_PID")
        wait_until(lambda: os.path.exists(base + ".ready"))
        self.assertBlocked()
        self.release(base)
        self.assertEqual(proc.wait_exit(), 0, proc.output())
        self.assertIn("MAINTENANCE_RESULT=COMPLETED", proc.output())
        self.assertFree("after")

    def test_metadata_content_and_directory_preserved(self):
        before = self.lock_state()
        listing = sorted(os.listdir(self.tmp))
        proc = self.helper(["true"])
        self.assertEqual(proc.wait_exit(), 0, proc.output())
        self.assertEqual(self.lock_state(), before)
        with open(self.lock, "rb") as f:
            self.assertEqual(f.read(), b"")
        self.assertEqual(sorted(os.listdir(self.tmp)), listing)

    def test_update_script_style_truncating_open_is_not_a_metadata_change(self):
        # chrupipe-autoupdate.sh / chrupipe-rollback.sh: exec 9>LOCK (O_TRUNC), flock -n 9 fails
        before = os.stat(self.lock).st_mtime_ns
        script = ('sleep 0.05; exec 9>"$MAINT_LOCK_PATH"; '
                  'if flock -n 9; then exit 9; fi; sleep 0.3')
        proc = self.helper(["bash", "-c", script])
        rc = proc.wait_exit()
        self.assertEqual(rc, 0, proc.output())
        self.assertEqual(proc.output().splitlines()[-1], "MAINTENANCE_RESULT=COMPLETED")
        self.assertNotEqual(os.stat(self.lock).st_mtime_ns, before,
                            "the truncating open must really have bumped the mtime, or this test proves nothing")
        self.assertEqual(os.path.getsize(self.lock), 0)

    def test_helper_never_writes_or_unlocks(self):
        proc = self.helper(self.cmd("w", "none"))
        base = self.base("w")
        proc.wait_line("COMMAND_PID")
        wait_until(lambda: os.path.exists(base + ".ready"))
        self.assertEqual(os.path.getsize(self.lock), 0)
        self.release(base)
        proc.wait_exit()
        self.assertEqual(os.path.getsize(self.lock), 0)

    def test_same_inode_proof_and_self_check(self):
        base = self.base("sc")
        script = "%s -I %s --self-check; echo rc=$? > %s.sc" % (sys.executable, HELPER, base)
        proc = self.helper(["bash", "-c", script])
        self.assertEqual(proc.wait_exit(), 0, proc.output())
        with open(base + ".sc") as f:
            self.assertEqual(f.read().strip(), "rc=0")
        out = proc.find("LOCK path=")
        self.assertIsNotNone(out)
        self.assertIn("inode=%d" % os.stat(self.lock).st_ino, out)

    def test_self_check_fails_when_descriptor_was_closed(self):
        base = self.base("sc2")
        script = ('eval "exec ${MAINT_LOCK_FD}>&-"; %s -I %s --self-check; echo rc=$? > %s.sc' % (sys.executable, HELPER, base))
        proc = self.helper(["bash", "-c", script])
        self.assertEqual(proc.wait_exit(), 0, proc.output())
        with open(base + ".sc") as f:
            self.assertEqual(f.read().strip(), "rc=1")

    def test_command_failure_exit_70_and_lock_free(self):
        proc = self.helper(["bash", "-c", "exit 3"])
        self.assertEqual(proc.wait_exit(), 70, proc.output())
        self.assertIn("MAINTENANCE_RESULT=FAILED", proc.output())
        self.assertNoCompleted(proc)
        self.assertFree()

    def test_timeout_leaves_holder_alone(self):
        holder, rel = self.start_holder()
        before = self.lock_state()
        t0 = time.monotonic()
        proc = self.helper(["true"], wait="1.5")
        self.assertEqual(proc.wait_exit(), 67, proc.output())
        self.assertLess(time.monotonic() - t0, 8)
        self.assertTrue(holder.running())
        self.assertBlocked("holder must still hold the lock")
        self.assertEqual(self.lock_state(), before)
        self.assertNoCompleted(proc)

    def test_waits_for_running_update_to_finish_naturally(self):
        holder, rel = self.start_holder()
        proc = self.helper(self.cmd("w2", "none"), wait="30")
        time.sleep(0.8)
        self.assertTrue(proc.running())
        self.assertIsNone(proc.find("COMMAND_PID"))
        self.assertTrue(holder.running(), "the running update must not be disturbed")
        open(rel, "w").close()
        proc.wait_line("COMMAND_PID")
        self.release(self.base("w2"))
        self.assertEqual(proc.wait_exit(), 0, proc.output())

    def test_replaced_while_waiting_aborts_66(self):
        holder, rel = self.start_holder()
        proc = self.helper(["true"], wait="30")
        time.sleep(0.8)
        newfile = os.path.join(self.tmp, "new.lock")
        self.make_lock(newfile)
        os.rename(newfile, self.lock)
        open(rel, "w").close()
        self.assertEqual(proc.wait_exit(), 66, proc.output())
        self.assertNoCompleted(proc)
        self.assertIsNone(proc.find("COMMAND_PID"))

    def test_updater_and_rollback_style_competitor_blocked_by_helper_lock(self):
        proc = self.helper(self.cmd("cmpt", "none"))
        wait_until(lambda: os.path.exists(self.base("cmpt") + ".ready"))
        # exactly what the shell scripts do: open with > (O_WRONLY|O_CREAT|O_TRUNC), flock -n
        rc = subprocess.run(["bash", "-c", 'exec 9>"%s"; flock -n 9' % self.lock]).returncode
        self.assertEqual(rc, 1)
        self.assertEqual(os.path.getsize(self.lock), 0)
        self.release(self.base("cmpt"))
        proc.wait_exit()
        rc = subprocess.run(["bash", "-c", 'exec 9>"%s"; flock -n 9' % self.lock]).returncode
        self.assertEqual(rc, 0)


# ------------------------------------------------------------------ preflight aborts

class PreflightTests(Base):
    def test_missing_file_exit_65_and_nothing_created(self):
        os.unlink(self.lock)
        proc = self.helper(["true"])
        self.assertEqual(proc.wait_exit(), 65, proc.output())
        self.assertFalse(os.path.exists(self.lock))
        self.assertNoCompleted(proc)

    def test_non_empty_lock_exit_66_and_untouched(self):
        os.unlink(self.lock)
        self.make_lock(self.lock, b"x")
        before = self.lock_state()
        proc = self.helper(["true"])
        self.assertEqual(proc.wait_exit(), 66, proc.output())
        self.assertIn("size is 1, expected 0", proc.output())
        self.assertNoCompleted(proc)
        self.assertEqual(self.lock_state(), before)
        with open(self.lock, "rb") as f:
            self.assertEqual(f.read(), b"x")

    def test_symlink_exit_66_target_untouched(self):
        target = os.path.join(self.tmp, "target")
        self.make_lock(target)
        before = os.stat(target).st_mtime_ns
        os.unlink(self.lock)
        os.symlink(target, self.lock)
        proc = self.helper(["true"])
        self.assertEqual(proc.wait_exit(), 66, proc.output())
        self.assertEqual(os.stat(target).st_mtime_ns, before)

    def test_directory_and_fifo_exit_66_and_do_not_block(self):
        os.unlink(self.lock)
        os.mkdir(self.lock)
        self.assertEqual(self.helper(["true"]).wait_exit(10), 66)
        os.rmdir(self.lock)
        os.mkfifo(self.lock, 0o644)
        self.assertEqual(self.helper(["true"]).wait_exit(10), 66)

    def test_hard_link_exit_66(self):
        os.link(self.lock, os.path.join(self.tmp, "alias"))
        self.assertEqual(self.helper(["true"]).wait_exit(), 66)

    def test_world_writable_exit_66(self):
        os.chmod(self.lock, 0o666)
        self.assertEqual(self.helper(["true"], **{"--expect-mode": "666"}).wait_exit(), 66)

    def test_expectation_mismatches_exit_66(self):
        self.assertEqual(self.helper(["true"], **{"--expect-owner": "nobody-such-user"}).wait_exit(), 66)
        self.assertEqual(self.helper(["true"], **{"--expect-group": "nobody-such-group"}).wait_exit(), 66)
        self.assertEqual(self.helper(["true"], **{"--expect-mode": "600"}).wait_exit(), 66)
        ino = os.stat(self.lock).st_ino
        self.assertEqual(self.helper(["true"], extra=["--expect-inode", str(ino + 1)]).wait_exit(), 66)
        self.assertEqual(self.helper(["true"], extra=["--expect-inode", str(ino)]).wait_exit(), 0)

    @unittest.skipIf(os.geteuid() == 0, "root can open any file")
    def test_not_writable_exit_66_and_unmodified(self):
        os.chmod(self.lock, 0o444)
        before = self.lock_state()
        proc = self.helper(["true"], **{"--expect-mode": "444"})
        self.assertEqual(proc.wait_exit(), 66, proc.output())
        self.assertEqual(self.lock_state(), before)

    def test_usage_errors_exit_64(self):
        p = Proc([sys.executable, "-I", HELPER, "--lock", self.lock])
        self.procs.append(p)
        self.assertEqual(p.wait_exit(10), 64)
        p = Proc([sys.executable, "-I", HELPER, "--lock", self.lock] + self.expect_args() + ["--"])
        self.procs.append(p)
        self.assertEqual(p.wait_exit(10), 64)


# ------------------------------------------------------------------ signals while the command runs

class SignalDuringCommandTests(Base):
    def run_signal(self, signame):
        base = self.base("sg")
        proc = self.helper(child_command(base, "exit_on_signal,sleeper"))
        proc.wait_line("COMMAND_PID")
        wait_until(lambda: os.path.exists(base + ".ready"))
        with open(base + ".sleeper") as f:
            sleeper = int(f.read())
        self.pids.append(sleeper)
        os.kill(proc.p.pid, getattr(signal, signame))
        rc = proc.wait_exit()
        with open(base + ".sigs") as f:
            self.assertEqual(f.read().split(), [signame])
        wait_until(lambda: not alive(sleeper), 5, what="the same-group sleeper to die")
        self.assertEqual(rc, 0, proc.output())
        self.assertIn("SIGNALS_RECEIVED=" + signame, proc.output())
        self.assertFree()

    def test_sigterm_forwarded_to_command_and_group(self):
        self.run_signal("SIGTERM")

    def test_sigint_forwarded(self):
        self.run_signal("SIGINT")

    def test_sighup_forwarded(self):
        self.run_signal("SIGHUP")

    def test_command_ignoring_sigterm_keeps_lock_and_helper_waits(self):
        base = self.base("ig")
        proc = self.helper(child_command(base, "ignore"))
        cpid = pid_from(proc.wait_line("COMMAND_PID"), "COMMAND_PID")
        wait_until(lambda: os.path.exists(base + ".ready"))
        os.kill(proc.p.pid, signal.SIGTERM)
        proc.wait_line("FORWARDED SIGTERM")
        time.sleep(0.7)
        self.assertTrue(proc.running(), "the helper must keep waiting")
        self.assertTrue(alive(cpid))
        self.assertBlocked()
        os.kill(cpid, signal.SIGKILL)  # the operator ends the command
        rc = proc.wait_exit()
        self.assertEqual(rc, 70, proc.output())
        self.assertFree()

    def test_sigkill_of_helper_does_not_drop_the_lock(self):
        """The required SIGKILL survival test."""
        base = self.base("kill")
        proc = self.helper(child_command(base, "none"))
        cpid = pid_from(proc.wait_line("COMMAND_PID"), "COMMAND_PID")
        self.pids.append(cpid)
        wait_until(lambda: os.path.exists(base + ".ready"))
        self.assertBlocked("(before the kill)")
        os.kill(proc.p.pid, signal.SIGKILL)
        proc.p.wait(10)
        self.assertTrue(alive(cpid), "the command must survive the helper")
        self.assertBlockedFor(2.0, "(after SIGKILL of the helper only)")
        self.assertEqual(self.probe_flock(), 1)
        self.release(base)
        wait_until(lambda: not alive(cpid), 10, what="the command to exit")
        self.wait_free()
        self.assertFree()

    def test_sigkill_of_helper_then_command_frees_lock(self):
        base = self.base("kill2")
        proc = self.helper(child_command(base, "none"))
        cpid = pid_from(proc.wait_line("COMMAND_PID"), "COMMAND_PID")
        wait_until(lambda: os.path.exists(base + ".ready"))
        os.kill(proc.p.pid, signal.SIGKILL)
        proc.p.wait(10)
        self.assertBlocked()
        os.kill(cpid, signal.SIGKILL)
        self.wait_free()

    def test_grandchild_keeps_lock_and_probe_reports_descendant(self):
        base = self.base("gc")
        proc = self.helper(child_command(base, "grandchild"))
        rc = proc.wait_exit()
        with open(base + ".gc") as f:
            gc = int(f.read())
        self.pids.append(gc)
        self.assertEqual(rc, 71, proc.output())
        self.assertIn("descendant", proc.output())
        self.assertIn("held by another process", proc.output())
        self.assertIn("an update/rollback that started after the release", proc.output())
        self.assertNoCompleted(proc)
        self.assertBlocked("the grandchild still holds the descriptor")
        self.release(base)
        self.wait_free()


# ------------------------------------------------------------------ pathname and metadata checks after the command

class PathVerificationTests(Base):
    def run_script(self, script):
        proc = self.helper(["bash", "-c", script])
        rc = proc.wait_exit()
        return proc, rc

    def test_normal_run_completed(self):
        proc, rc = self.run_script("true")
        self.assertEqual(rc, 0, proc.output())
        self.assertEqual(proc.output().splitlines()[-1], "MAINTENANCE_RESULT=COMPLETED")

    def test_rename_over_lock_path_exit_74(self):
        other = os.path.join(self.tmp, "other.lock")
        self.make_lock(other)
        other_state = os.stat(other).st_ino
        proc, rc = self.run_script('mv "%s" "$MAINT_LOCK_PATH"' % other)
        self.assertEqual(rc, 74, proc.output())
        self.assertNoCompleted(proc)
        self.assertEqual(os.stat(self.lock).st_ino, other_state, "the helper must not touch the new file")

    def test_unlink_lock_path_exit_74(self):
        proc, rc = self.run_script('rm "$MAINT_LOCK_PATH"')
        self.assertEqual(rc, 74, proc.output())
        self.assertNoCompleted(proc)
        self.assertFalse(os.path.exists(self.lock), "the helper must not recreate the lock file")

    def test_symlink_replacement_exit_74(self):
        proc, rc = self.run_script('ln "$MAINT_LOCK_PATH" "%s/alias" && rm "$MAINT_LOCK_PATH" '
                                   '&& ln -s "%s/alias" "$MAINT_LOCK_PATH"' % (self.tmp, self.tmp))
        self.assertEqual(rc, 74, proc.output())
        self.assertIn("symlink", proc.output())
        self.assertNoCompleted(proc)

    def test_append_byte_exit_69(self):
        proc, rc = self.run_script('echo x >> "$MAINT_LOCK_PATH"')
        self.assertEqual(rc, 69, proc.output())
        self.assertNoCompleted(proc)

    def test_hard_link_created_exit_69(self):
        proc, rc = self.run_script('ln "$MAINT_LOCK_PATH" "%s/alias"' % self.tmp)
        self.assertEqual(rc, 69, proc.output())
        self.assertNoCompleted(proc)

    def test_command_failed_and_path_replaced_reports_both(self):
        other = os.path.join(self.tmp, "o2.lock")
        self.make_lock(other)
        proc, rc = self.run_script('mv "%s" "$MAINT_LOCK_PATH"; exit 5' % other)
        self.assertEqual(rc, 74, proc.output())
        out = proc.output()
        self.assertIn("command exited with status 5", out)
        self.assertIn("different file", out)
        self.assertNoCompleted(proc)

    def test_failures_release_the_lock(self):
        proc, rc = self.run_script('echo x >> "$MAINT_LOCK_PATH"')
        self.assertEqual(rc, 69)
        self.assertEqual(self.probe_python(), 0)


# ------------------------------------------------------------------ the driver (seam) tests

class SpawnFailureTests(Base):
    """F1-F9"""

    def test_f1_nonexistent_command_exit_75(self):
        spec = {"command": ["/nonexistent/maintenance-script"], "check_children_after": True}
        proc = self.driver(spec)
        self.assertEqual(proc.wait_exit(), 75, proc.output())
        self.assertIn("CHILDREN_LEFT=0", proc.output())
        self.assertIn("FileNotFoundError", proc.output())
        self.assertNoCompleted(proc)
        self.assertFree()

    def test_f1b_cli_nonexistent_command(self):
        proc = self.helper(["/nonexistent/maintenance-script"])
        self.assertEqual(proc.wait_exit(), 75, proc.output())
        self.assertNoCompleted(proc)
        self.assertFree()

    def test_f2_not_executable_and_directory_exit_75(self):
        plain = os.path.join(self.tmp, "plain.sh")
        with open(plain, "w") as f:
            f.write("#!/bin/sh\ntrue\n")
        os.chmod(plain, 0o644)
        for target in (plain, self.tmp):
            proc = self.driver({"command": [target], "check_children_after": True})
            self.assertEqual(proc.wait_exit(), 75, proc.output())
            self.assertIn("PermissionError", proc.output())
            self.assertIn("CHILDREN_LEFT=0", proc.output())
            self.assertNoCompleted(proc)
        self.assertFree()

    def test_f3_fork_failure_before_any_child_exit_75(self):
        proc = self.driver({"command": ["true"], "fail_spawn": "EAGAIN", "check_children_after": True})
        self.assertEqual(proc.wait_exit(), 75, proc.output())
        self.assertIn("CHILDREN_LEFT=0", proc.output())
        self.assertNoCompleted(proc)
        self.assertFree()

    def test_f4_signals_during_failed_spawn_are_reported(self):
        proc = self.driver({"command": ["true"], "fail_spawn": "EAGAIN",
                            "signals_before_spawn": ["SIGHUP", "SIGTERM", "SIGTERM"]})
        self.assertEqual(proc.wait_exit(), 75, proc.output())
        self.assertIn("SIGNALS_RECEIVED=SIGHUP,SIGTERM,SIGTERM", proc.output())
        self.assertNoCompleted(proc)
        self.assertFree()

    def test_f5_live_partial_child_keeps_lock_until_it_exits(self):
        proc = self.driver({"command": ["true"], "raise_after_children": True,
                            "children": [{"tag": "A", "modes": "none"}]})
        proc.wait_line("CHILD tag=A")
        wait_until(lambda: proc.find("REAPED") is None and proc.running())
        time.sleep(0.5)
        self.assertBlockedFor(1.0, "(helper still alive, partial child running)")
        self.assertTrue(proc.running())
        self.release(os.path.join(self.tmp, "A"))
        self.assertEqual(proc.wait_exit(), 76, proc.output())
        self.assertNoCompleted(proc)
        self.wait_free()

    def test_f5b_pending_sigterm_forwarded_to_partial_child(self):
        proc = self.driver({"command": ["true"], "raise_after_children": True,
                            "signals_before_spawn": ["SIGTERM"],
                            "children": [{"tag": "A", "modes": "exit_on_signal"}]})
        self.assertEqual(proc.wait_exit(), 76, proc.output())
        with open(os.path.join(self.tmp, "A.sigs")) as f:
            self.assertEqual(f.read().split(), ["SIGTERM"])
        self.assertIn("SIGNALS_RECEIVED=SIGTERM", proc.output())
        self.assertNoCompleted(proc)
        self.wait_free()

    def test_f6_partial_child_already_exited_is_reaped_and_reported(self):
        proc = self.driver({"command": ["true"], "raise_after_children": True,
                            "children": [{"tag": "A", "modes": "exit"}], "wait_zombie": ["A"]})
        self.assertEqual(proc.wait_exit(), 76, proc.output())
        self.assertIn("REAPED pid=", proc.output())
        self.assertNoCompleted(proc)
        self.assertFree()

    def test_f7_unexpected_child_before_spawn_aborts_72_and_never_starts(self):
        base = self.base("cmdF7")
        proc = self.driver({"command": child_command(base, "started"),
                            "pre_children": [{"tag": "P", "modes": "none"}]})
        proc.wait_line("CHILD tag=P")
        time.sleep(0.8)
        self.assertTrue(proc.running())
        self.assertBlocked("(helper waits for the unexpected child)")
        self.release(os.path.join(self.tmp, "P"))
        self.assertEqual(proc.wait_exit(), 72, proc.output())
        self.assertFalse(os.path.exists(base + ".started"), "the command must never start")
        self.assertNoCompleted(proc)
        self.wait_free()

    def test_f8_failed_popen_never_leaves_a_child(self):
        proc = Proc([sys.executable, "-I", THIS, "--f8"])
        self.procs.append(proc)
        self.assertEqual(proc.wait_exit(120), 0, proc.output())
        self.assertIn("F8 ok: 100 failed spawns, no child left", proc.output())
        print("\n    F8 interpreter: " + (proc.find("PYTHON ") or "?"))

    def test_f9_every_failure_runs_verification_and_never_says_completed(self):
        # path replaced while a spawn fails: the lock is still held, so it is caught
        other = os.path.join(self.tmp, "o9.lock")
        self.make_lock(other)
        proc = self.driver({"command": ["/nonexistent/x"], "replace_lock_before_spawn": other})
        rc = proc.wait_exit()
        self.assertEqual(rc, 74, proc.output())
        self.assertIn("spawn failed", proc.output())
        self.assertNoCompleted(proc)


class StartupSignalTests(Base):
    """S1-S7"""

    def sleeper_command(self, tag):
        return child_command(self.base(tag), "none")

    def test_s1_signal_before_real_popen_reaches_the_command(self):
        t0 = time.monotonic()
        proc = self.driver({"command": self.sleeper_command("s1"), "signals_before_spawn": ["SIGTERM"]})
        rc = proc.wait_exit()
        self.assertEqual(rc, 70, proc.output())
        self.assertIn("COMMAND_EXIT=-15", proc.output())
        self.assertIn("FORWARDED SIGTERM", proc.output())
        self.assertIn("SIGNALS_RECEIVED=SIGTERM", proc.output())
        self.assertLess(time.monotonic() - t0, 10)
        self.assertNoCompleted(proc)
        self.assertFree()

    def test_s2_signal_after_popen_before_group_recorded(self):
        proc = self.driver({"command": self.sleeper_command("s2"), "signals_after_spawn": ["SIGTERM"]})
        rc = proc.wait_exit()
        self.assertEqual(rc, 70, proc.output())
        self.assertIn("COMMAND_EXIT=-15", proc.output())
        self.assertIn("FORWARDED SIGTERM", proc.output())
        self.assertFree()

    def test_s3_signal_before_prespawn_check_prevents_start(self):
        base = self.base("s3")
        proc = self.driver({"command": child_command(base, "started"), "signals_in_probe": ["SIGHUP"]})
        self.assertEqual(proc.wait_exit(), 73, proc.output())
        self.assertFalse(os.path.exists(base + ".started"))
        self.assertIsNone(proc.find("COMMAND_PID"))
        self.assertNoCompleted(proc)
        self.assertFree()

    def test_s3b_signal_just_before_spawn_prevents_start(self):
        base = self.base("s3b")
        proc = self.driver({"command": child_command(base, "started"), "signals_at_before_spawn": ["SIGTERM"]})
        self.assertEqual(proc.wait_exit(), 73, proc.output())
        self.assertFalse(os.path.exists(base + ".started"))
        self.assertIsNone(proc.find("COMMAND_PID"))
        self.assertNoCompleted(proc)
        self.assertFree()

    def test_s4_multiple_signals_forwarded_once_each_in_order(self):
        base = self.base("s4")
        proc = self.driver({"command": child_command(base, "none"),
                            "signals_after_spawn": ["SIGHUP", "SIGTERM", "SIGTERM", "SIGHUP"]})
        self.assertEqual(proc.wait_exit(), 70, proc.output())
        out = proc.output()
        self.assertEqual(out.count("FORWARDED SIGHUP"), 1)
        self.assertEqual(out.count("FORWARDED SIGTERM"), 1)
        self.assertLess(out.index("FORWARDED SIGHUP"), out.index("FORWARDED SIGTERM"))
        self.assertNotIn("SIGKILL", out.replace("SIGNALS_RECEIVED", ""))
        self.assertIn("SIGNALS_RECEIVED=SIGHUP,SIGTERM,SIGTERM,SIGHUP", out)

    def test_s5_signal_while_waiting_for_the_lock(self):
        holder, rel = self.start_holder()
        t0 = time.monotonic()
        proc = self.driver({"command": ["true"], "signals_when_waiting": ["SIGTERM"], "wait": 30})
        self.assertEqual(proc.wait_exit(), 73, proc.output())
        self.assertLess(time.monotonic() - t0, 5)
        self.assertTrue(holder.running())
        self.assertBlocked()

    def test_s6_end_to_end_signal_never_lets_the_command_finish(self):
        rng = random.Random(7)
        for i in range(100):
            work = os.path.join(self.tmp, "s6-%d" % i)
            os.mkdir(work)
            script = "touch %s/started; sleep 3; touch %s/finished" % (work, work)
            argv = [sys.executable, "-I", HELPER, "--lock", self.lock, "--wait", "30"] + self.expect_args() + ["--", "bash", "-c", script]
            p = subprocess.Popen(argv, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            time.sleep(rng.uniform(0.0, 0.2))
            p.send_signal(signal.SIGTERM)
            p.wait(30)
            self.assertFalse(os.path.exists(work + "/finished"), "iteration %d: the command ran to completion" % i)
            self.wait_free(5)

    def test_s7_s1_repeated(self):
        for i in range(50):
            proc = self.driver({"command": self.sleeper_command("s7-%d" % i), "signals_before_spawn": ["SIGTERM"]})
            self.assertEqual(proc.wait_exit(), 70, "iteration %d\n%s" % (i, proc.output()))
            self.assertIn("COMMAND_EXIT=-15", proc.output())


class ChildAccountingTests(Base):
    """C1-C12"""

    def children_spec(self, tags, **extra):
        spec = {"command": ["true"], "raise_after_children": True,
                "children": [{"tag": t, "modes": m} for t, m in tags]}
        spec.update(extra)
        return spec

    def child_pid(self, proc, tag):
        return pid_from(proc.wait_line("CHILD tag=%s " % tag), "pid")

    def test_c1_exited_child_plus_live_child(self):
        proc = self.driver(self.children_spec([("A", "exit"), ("B", "none")], wait_zombie=["A"]))
        pid_a = self.child_pid(proc, "A")
        self.child_pid(proc, "B")
        proc.wait_line("REAPED pid=%d" % pid_a)
        self.assertBlockedFor(1.0, "(B is still live)")
        self.release(os.path.join(self.tmp, "B"))
        self.assertEqual(proc.wait_exit(), 76, proc.output())
        self.assertNoCompleted(proc)
        self.wait_free()

    def test_c2_reaping_one_child_never_releases_the_lock(self):
        proc = self.driver(self.children_spec([("A", "none"), ("B", "none"), ("C", "none")]))
        pids = {t: self.child_pid(proc, t) for t in "ABC"}
        self.assertBlocked()
        for tag in "AB":
            self.release(os.path.join(self.tmp, tag))
            proc.wait_line("REAPED pid=%d" % pids[tag])
            self.assertTrue(proc.running(), "helper must keep waiting after reaping %s" % tag)
            self.assertBlockedFor(0.7, "(after %s was reaped)" % tag)
        self.release(os.path.join(self.tmp, "C"))
        self.assertEqual(proc.wait_exit(), 76, proc.output())
        self.wait_free()

    def test_c3_mixed_exited_and_live(self):
        proc = self.driver(self.children_spec([("E1", "exit"), ("E2", "exit"), ("L1", "none"), ("L2", "none")],
                                              wait_zombie=["E1", "E2"]))
        pids = {t: self.child_pid(proc, t) for t in ("E1", "E2", "L1", "L2")}
        proc.wait_line("REAPED pid=%d" % pids["E1"])
        proc.wait_line("REAPED pid=%d" % pids["E2"])
        self.assertBlockedFor(0.8)
        self.release(os.path.join(self.tmp, "L1"))
        proc.wait_line("REAPED pid=%d" % pids["L1"])
        self.assertBlockedFor(0.8, "(L2 still live)")
        self.release(os.path.join(self.tmp, "L2"))
        self.assertEqual(proc.wait_exit(), 76, proc.output())
        self.assertEqual(proc.output().count("REAPED pid="), 4)

    def test_c4_child_exits_while_the_helper_enumerates(self):
        proc = self.driver(self.children_spec([("A", "record"), ("B", "record")],
                                              signals_before_spawn=["SIGHUP"], enumerate_release="A"))
        pid_a = self.child_pid(proc, "A")
        self.child_pid(proc, "B")
        proc.wait_line("REAPED pid=%d" % pid_a)
        self.assertTrue(proc.running())
        self.assertBlockedFor(1.0, "(B still live)")
        with open(os.path.join(self.tmp, "B.sigs")) as f:
            self.assertEqual(f.read().split(), ["SIGHUP"])
        self.release(os.path.join(self.tmp, "B"))
        self.assertEqual(proc.wait_exit(), 76, proc.output())

    def test_c5_lock_unavailable_until_the_last_possible_holder_exits(self):
        proc = self.driver(self.children_spec([("A", "none"), ("B", "none")]))
        self.child_pid(proc, "A")
        pid_b = self.child_pid(proc, "B")
        self.release(os.path.join(self.tmp, "A"))
        stop = time.monotonic() + 1.5
        while time.monotonic() < stop:
            self.assertEqual(self.probe_python(), 10)
            time.sleep(0.05)
        self.release(os.path.join(self.tmp, "B"))
        wait_until(lambda: not alive(pid_b), 10)
        proc.wait_exit()
        self.wait_free(5)

    def test_c6_child_that_closed_its_descriptor_is_still_waited_for(self):
        proc = self.driver(self.children_spec([("A", "closefd")]))
        self.child_pid(proc, "A")
        time.sleep(0.8)
        self.assertTrue(proc.running(), "the helper waits for every direct child")
        self.assertBlocked("(the helper's own descriptor holds the lock)")
        self.release(os.path.join(self.tmp, "A"))
        self.assertEqual(proc.wait_exit(), 76)

    def test_c7_grandchild_descriptor_detected_after_child_reaped(self):
        proc = self.driver(self.children_spec([("A", "grandchild")], wait_zombie=["A"]))
        rc = proc.wait_exit()
        with open(os.path.join(self.tmp, "A.gc")) as f:
            self.pids.append(int(f.read()))
        self.assertEqual(rc, 76, proc.output())
        self.assertIn("descendant", proc.output())
        self.assertBlocked("(the grandchild still holds the descriptor)")
        self.release(os.path.join(self.tmp, "A"))
        self.wait_free()

    def test_c8_pending_sigterm_goes_only_to_the_partial_children(self):
        bystander = os.path.join(self.tmp, "by")
        self.bases.append(bystander)
        by = subprocess.Popen(child_command(bystander, "record"), start_new_session=True)
        self.pids.append(by.pid)
        wait_until(lambda: os.path.exists(bystander + ".ready"))
        proc = self.driver(self.children_spec([("A", "exit_on_signal"), ("B", "exit_on_signal")],
                                              signals_before_spawn=["SIGTERM"]))
        self.assertEqual(proc.wait_exit(), 76, proc.output())
        for tag in "AB":
            with open(os.path.join(self.tmp, tag + ".sigs")) as f:
                self.assertEqual(f.read().split(), ["SIGTERM"])
        self.assertFalse(os.path.exists(bystander + ".sigs"), "an unrelated process must get no signal")
        self.assertTrue(alive(by.pid))
        self.release(bystander)
        by.wait(10)

    def test_c9_child_identification_unavailable_waits_without_signaling(self):
        proc = self.driver(self.children_spec([("A", "record")], signals_before_spawn=["SIGTERM"], no_list=True))
        self.child_pid(proc, "A")
        proc.wait_line("Child identification unavailable")
        time.sleep(0.6)
        self.assertTrue(proc.running())
        self.assertFalse(os.path.exists(os.path.join(self.tmp, "A.sigs")), "nothing may be signaled")
        self.assertBlocked()
        self.release(os.path.join(self.tmp, "A"))
        self.assertEqual(proc.wait_exit(), 76, proc.output())

    def test_c10_unexpected_exited_and_live_children_before_spawn(self):
        base = self.base("c10")
        proc = self.driver({"command": child_command(base, "started"),
                            "pre_children": [{"tag": "X", "modes": "exit"}, {"tag": "Y", "modes": "none"}],
                            "wait_zombie": ["X"]})
        self.child_pid(proc, "X")
        self.child_pid(proc, "Y")
        time.sleep(0.8)
        self.assertTrue(proc.running())
        self.assertBlocked()
        self.assertFalse(os.path.exists(base + ".started"))
        self.release(os.path.join(self.tmp, "Y"))
        self.assertEqual(proc.wait_exit(), 72, proc.output())
        self.assertFalse(os.path.exists(base + ".started"))
        self.assertNoCompleted(proc)

    def test_c11_no_completed_in_any_accounting_case(self):
        proc = self.driver(self.children_spec([("A", "exit")], wait_zombie=["A"]))
        proc.wait_exit()
        self.assertNoCompleted(proc)
        self.assertIn("MAINTENANCE_RESULT=FAILED", proc.output())

    def test_c12_sigchld_ignored_at_start_still_counts_correctly(self):
        proc = self.driver(self.children_spec([("A", "exit"), ("B", "none")], wait_zombie=["A"],
                                              ignore_sigchld=True))
        pid_a = self.child_pid(proc, "A")
        self.child_pid(proc, "B")
        proc.wait_line("REAPED pid=%d" % pid_a)
        self.assertBlockedFor(0.8)
        self.release(os.path.join(self.tmp, "B"))
        self.assertEqual(proc.wait_exit(), 76, proc.output())


# ------------------------------------------------------------------ updater and rollback under the lock

@unittest.skipUnless(LINUX and shutil.which("flock") and shutil.which("git") and shutil.which("bash"),
                     "needs Linux with flock, git and bash")
class UpdaterRollbackTests(Base):
    def setUp(self):
        Base.setUp(self)
        env = dict(os.environ, GIT_AUTHOR_NAME="t", GIT_AUTHOR_EMAIL="t@t", GIT_COMMITTER_NAME="t",
                   GIT_COMMITTER_EMAIL="t@t")
        git = lambda *a, cwd=None: subprocess.run(["git"] + list(a), cwd=cwd, check=True, env=env,
                                                  stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        self.bare = os.path.join(self.tmp, "origin.git")
        self.repo = os.path.join(self.tmp, "repo")
        git("init", "-q", "--bare", "-b", "main", self.bare)
        git("clone", "-q", self.bare, self.repo)
        git("checkout", "-q", "-B", "main", cwd=self.repo)
        with open(os.path.join(self.repo, "f"), "w") as f:
            f.write("x\n")
        git("add", "f", cwd=self.repo)
        git("commit", "-q", "-m", "init", cwd=self.repo)
        git("push", "-q", "-u", "origin", "main", cwd=self.repo)
        os.makedirs(os.path.join(self.repo, "deploy"))
        for name in ("chrupipe-autoupdate.sh", "chrupipe-rollback.sh"):
            shutil.copy(os.path.join(DEPLOY, name), os.path.join(self.repo, "deploy", name))
        self.head = git("rev-parse", "HEAD", cwd=self.repo).stdout.decode().strip()
        gitdir = os.path.join(self.repo, ".git")
        with open(os.path.join(gitdir, "chrupipe-deployed-commit"), "w") as f:
            f.write(self.head + "\n")
        self.lock = os.path.join(gitdir, "chrupipe-autoupdate.lock")
        self.make_lock(self.lock)
        self.stamp = os.path.join(gitdir, "chrupipe-last-build")
        bindir = os.path.join(self.tmp, "bin")
        os.makedirs(bindir)
        with open(os.path.join(bindir, "docker"), "w") as f:
            f.write("#!/bin/sh\nexit 0\n")
        os.chmod(os.path.join(bindir, "docker"), 0o755)
        self.env = dict(os.environ, PATH=bindir + os.pathsep + os.environ["PATH"])

    def updater(self):
        return subprocess.run(["bash", os.path.join(self.repo, "deploy/chrupipe-autoupdate.sh")],
                              cwd=self.repo, env=self.env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                              text=True, timeout=60)

    def rollback(self):
        return subprocess.run(["bash", os.path.join(self.repo, "deploy/chrupipe-rollback.sh"), "--yes"],
                              cwd=self.repo, env=self.env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                              text=True, timeout=60)

    def head_now(self):
        return subprocess.run(["git", "rev-parse", "HEAD"], cwd=self.repo, stdout=subprocess.PIPE,
                              text=True).stdout.strip()

    def under_lock(self, holder_kind):
        if holder_kind == "external":
            holder, rel = self.start_holder()
            return lambda: open(rel, "w").close()
        proc = self.helper(self.cmd("ur", "none"))
        wait_until(lambda: os.path.exists(self.base("ur") + ".ready"))

        def release():
            self.release(self.base("ur"))
            rc = proc.wait_exit()
            # the updater/rollback ticks that ran under the helper's lock must not have upset it
            self.assertEqual(rc, 0, proc.output())
            self.assertEqual(proc.output().splitlines()[-1], "MAINTENANCE_RESULT=COMPLETED", proc.output())
        return release

    def check_cycle(self, holder_kind):
        self.assertFalse(os.path.exists(self.stamp))
        release = self.under_lock(holder_kind)
        r = self.updater()
        self.assertEqual(r.returncode, 0, r.stdout)
        self.assertEqual(r.stdout.strip(), "Another update is already running; skipping.")
        self.assertFalse(os.path.exists(self.stamp), "a skipped run must not do anything")
        r = self.rollback()
        self.assertEqual(r.returncode, 1, r.stdout)
        self.assertEqual(r.stdout.strip(), "An update is running right now; try again in a minute.")
        self.assertEqual(self.head_now(), self.head)
        release()
        wait_until(lambda: self.probe_python() == 0, 10, what="the lock to be released")
        # after release both scripts get past the lock and do their normal work
        r = self.updater()
        self.assertEqual(r.returncode, 0, r.stdout)
        self.assertTrue(os.path.exists(self.stamp), "the updater must run normally once the lock is free")
        r = self.rollback()
        self.assertEqual(r.returncode, 1, r.stdout)
        self.assertIn("No previous version recorded yet", r.stdout)

    def test_skip_and_refuse_under_external_lock_then_work_after_release(self):
        self.check_cycle("external")

    def test_skip_and_refuse_under_helper_lock_then_work_after_release(self):
        self.check_cycle("helper")


# ------------------------------------------------------------------ the driver


# ------------------------------------------------------------------ FIFO races, supervision failures, late signals

class FifoRaceTests(Base):
    def test_regular_file_locking_and_competitor_refusal_with_revised_flags(self):
        self.assertTrue(self.mod.open_flags() & os.O_NONBLOCK)
        self.assertIn(b"O_NONBLOCK", self.mod.PROBE_CODE.encode())
        base = self.base("reg")
        proc = self.helper(child_command(base, "none"))
        proc.wait_line("COMMAND_PID")
        self.assertBlocked("the helper's descriptor holds the lock")
        # the descriptor the command inherited must not be left non-blocking
        cpid = pid_from(proc.find("COMMAND_PID"), "COMMAND_PID")
        wait_until(lambda: os.path.exists(base + ".ready"))
        fdnum = [n for n in os.listdir("/proc/%d/fd" % cpid)
                 if os.readlink("/proc/%d/fd/%s" % (cpid, n)) == self.lock]
        self.assertTrue(fdnum, "the command inherited the lock descriptor")
        with open("/proc/%d/fdinfo/%s" % (cpid, fdnum[0])) as f:
            flags = int([l for l in f.read().splitlines() if l.startswith("flags:")][0].split()[1], 8)
        self.assertFalse(flags & os.O_NONBLOCK, "O_NONBLOCK must be cleared on the validated descriptor")
        self.assertTrue(flags & os.O_APPEND, "O_APPEND must be kept")
        self.release(base)
        self.assertEqual(proc.wait_exit(), 0, proc.output())
        self.assertFree()

    def test_fifo_swapped_in_before_the_initial_open_exit_66(self):
        proc = self.driver({"command": ["true"], "fifo_before_open": True})
        rc = proc.wait_exit(timeout=15)
        self.assertEqual(rc, 66, proc.output())
        self.assertIn("FIFO", proc.output())
        self.assertNoCompleted(proc)
        self.assertNotIn("COMMAND_PID", proc.output())

    def test_fifo_swapped_in_before_the_post_release_probe_exit_74(self):
        proc = self.helper(["bash", "-c", 'mv "$MAINT_LOCK_PATH" "$MAINT_LOCK_PATH.orig" && mkfifo "$MAINT_LOCK_PATH"'])
        rc = proc.wait_exit(timeout=15)
        self.assertEqual(rc, 74, proc.output())
        out = proc.output()
        self.assertIn("MAINTENANCE_RESULT=FAILED", out)
        self.assertNoCompleted(proc)
        self.assertTrue(os.path.exists(self.lock + ".orig"))


class SupervisionFailureTests(Base):
    def test_one_time_exception_after_spawn_recovers_and_finishes_normally(self):
        base = self.base("rec")
        proc = self.driver({"command": child_command(base, "none"), "raise_once_in_phase": "spawned"})
        proc.wait_line("INTERNAL ERROR 1/")
        wait_until(lambda: os.path.exists(base + ".ready"))
        time.sleep(0.5)
        self.assertTrue(proc.running(), "the helper must keep waiting for the command")
        self.assertBlocked("recovery must not release the lock while the command lives")
        self.assertNoCompleted(proc)
        self.release(base)
        rc = proc.wait_exit()
        out = proc.output()
        self.assertEqual(rc, 72, out)
        self.assertIn("MAINTENANCE_RESULT=FAILED", out)
        self.assertIn("helper internal error after the command started", out)
        self.assertIn("COMMAND_EXIT=0", out, "the command itself succeeded")
        self.assertNoCompleted(proc)
        self.assertLess(out.index("INTERNAL ERROR"), out.index("COMMAND_EXIT=0"))
        self.assertFree("released only after the helper's verification and probe")

    def test_exception_and_command_failure_both_reported(self):
        proc = self.driver({"command": ["bash", "-c", "exit 3"], "raise_once_in_phase": "spawned"})
        rc = proc.wait_exit()
        self.assertEqual(rc, 70, proc.output())
        self.assertIn("command exited with status 3", proc.output())
        self.assertIn("helper internal error", proc.output())
        self.assertNoCompleted(proc)

    def test_recovery_still_runs_the_path_verification(self):
        other = os.path.join(self.tmp, "o3.lock")
        self.make_lock(other)
        script = 'mv "%s" "$MAINT_LOCK_PATH"' % other
        proc = self.driver({"command": ["bash", "-c", script], "raise_once_in_phase": "spawned"})
        rc = proc.wait_exit()
        self.assertEqual(rc, 74, proc.output())  # the normal path check still ran
        self.assertNoCompleted(proc)

    def test_unrecoverable_supervision_failure_fails_closed(self):
        base = self.base("dead")
        proc = self.driver({"command": child_command(base, "none"), "raise_always_in_phase": "supervising"})
        # the helper may not be the driver's only output source: wait for it to give up
        rc = proc.wait_exit(timeout=20)
        out = proc.output()
        self.assertEqual(rc, 77, out)
        self.assertEqual(out.count("INTERNAL ERROR"), self.mod.MAX_SUPERVISION_FAILURES, out)
        self.assertIn("MAINTENANCE_RESULT=FAILED", out)
        self.assertNoCompleted(proc)
        self.assertIn("may still be running", out)
        self.assertIn("lock may remain held by its inherited descriptor", out)
        self.assertIn("WITHOUT verification or a post-release probe", out)
        self.assertNotIn("REAPED", out, "no premature cleanup")
        # the helper is gone, but the command's inherited descriptor still holds the lock
        wait_until(lambda: os.path.exists(base + ".ready"))
        self.assertBlocked("the command alive after the helper exited")
        self.release(base)
        self.wait_free()

    def test_broken_output_pipe_does_not_stop_supervision(self):
        base = self.base("pipe")
        argv = [sys.executable, "-I", HELPER, "--lock", self.lock, "--wait", "30"] + self.expect_args() + \
            ["--"] + child_command(base, "none")
        p = subprocess.Popen(argv, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
        try:
            self.assertIn(b"COMMAND_PID", p.stdout.readline() + p.stdout.readline())
            p.stdout.close()  # nobody reads the output any more: later writes fail with EPIPE
            wait_until(lambda: os.path.exists(base + ".ready"))
            time.sleep(0.5)
            self.assertIsNone(p.poll(), "supervision must continue")
            self.assertBlocked()
            self.release(base)
            self.assertEqual(p.wait(15), 0)
            self.assertFree()
        finally:
            if p.poll() is None:
                p.kill()
                p.wait(5)


class LateSignalTests(Base):
    def test_signal_after_the_leader_exited_is_recorded_not_forwarded(self):
        base = self.base("late")
        proc = self.driver({"command": child_command(base, "grandchild"),
                            "signals_at_phase": {"command_exited": ["SIGTERM"]}})
        rc = proc.wait_exit()
        out = proc.output()
        with open(base + ".gc") as f:
            gc = int(f.read())
        self.pids.append(gc)
        self.assertEqual(rc, 71, out)
        self.assertIn("SIGNALS_RECEIVED=SIGTERM", out)
        self.assertIn("Signals received after the command ended were not forwarded", out)
        self.assertNotIn("FORWARDED", out.split("COMMAND_EXIT=")[1], "nothing forwarded after the leader was reaped")
        self.assertTrue(alive(gc), "the descendant must not have been signalled")
        self.assertBlocked("the descendant keeps the lock")
        self.assertNoCompleted(proc)
        self.release(base)
        self.wait_free()


class ProbePathCheckTests(Base):
    def swapped(self, phase, kind, **extra):
        spec = {"command": ["true"], "swap_at_phase": {"phase": phase, "kind": kind}}
        spec.update(extra)
        proc = self.driver(spec)
        return proc, proc.wait_exit(timeout=15)

    def assertReplaced(self, proc, rc):
        out = proc.output()
        self.assertEqual(rc, 74, out)
        self.assertIn("MAINTENANCE_RESULT=FAILED", out)
        self.assertIn("different file", out)
        self.assertNoCompleted(proc)

    def test_control_no_replacement_completes(self):
        proc = self.driver({"command": ["true"]})
        self.assertEqual(proc.wait_exit(timeout=15), 0, proc.output())
        self.assertIn("MAINTENANCE_RESULT=COMPLETED", proc.output())
        self.assertIn("HELPER_FD_OPEN=0", proc.output())

    def test_replaced_by_regular_file_between_open_and_flock(self):
        proc, rc = self.swapped("probe_after_open", "regular")
        self.assertReplaced(proc, rc)

    def test_replaced_by_regular_file_between_flock_and_final_check(self):
        proc, rc = self.swapped("probe_after_flock", "regular")
        self.assertReplaced(proc, rc)

    def test_replaced_by_fifo_between_open_and_flock(self):
        proc, rc = self.swapped("probe_after_open", "fifo")
        self.assertReplaced(proc, rc)

    def test_replaced_by_fifo_between_flock_and_final_check(self):
        proc, rc = self.swapped("probe_after_flock", "fifo")
        self.assertReplaced(proc, rc)

    def test_replacement_is_not_hidden_by_a_command_failure(self):
        proc, rc = self.swapped("probe_after_flock", "regular", command=["bash", "-c", "exit 3"])
        self.assertEqual(rc, 74, proc.output())
        self.assertIn("command exited with status 3", proc.output())
        self.assertNoCompleted(proc)


class FinalizationFaultTests(Base):
    def faulty(self, fault=None, command=("true",), **extra):
        spec = {"command": list(command)}
        if fault:
            spec["fault"] = fault
        spec.update(extra)
        proc = self.driver(spec)
        return proc, proc.wait_exit(timeout=20)

    def assertFailedNotCompleted(self, proc):
        out = proc.output()
        self.assertIn("MAINTENANCE_RESULT=FAILED", out)
        self.assertNoCompleted(proc)
        return out

    def test_verification_raises(self):
        proc, rc = self.faulty("verify")
        out = self.assertFailedNotCompleted(proc)
        self.assertEqual(rc, 72, out)
        self.assertIn("verification failed unexpectedly", out)
        self.assertIn("HELPER_FD_OPEN=0", out, "the descriptor is still closed and the probe still runs")
        self.assertFree()

    def test_verification_raises_keeps_existing_reasons_and_precedence(self):
        proc, rc = self.faulty("verify", command=["bash", "-c", "exit 3"])
        out = self.assertFailedNotCompleted(proc)
        self.assertEqual(rc, 70, out)
        self.assertIn("command exited with status 3", out)
        self.assertIn("verification failed unexpectedly", out)

    def test_close_error_after_the_descriptor_was_closed(self):
        proc, rc = self.faulty("close_after")
        out = self.assertFailedNotCompleted(proc)
        self.assertEqual(rc, 72, out)
        self.assertIn("closing the lock descriptor failed", out)
        self.assertIn("its state: closed", out)
        self.assertIn("LOCK_FD_CLOSE_CALLS=1", out, "a failed close must not be retried")
        self.assertIn("HELPER_FD_OPEN=0", out)
        self.assertNotIn("no post-release probe was run", out, "closed state established: the probe ran")
        self.assertFree()

    def test_close_error_with_the_descriptor_still_open(self):
        proc, rc = self.faulty("close_ambiguous")
        out = self.assertFailedNotCompleted(proc)
        self.assertEqual(rc, 72, out)
        self.assertIn("its state: open", out)
        self.assertIn("may still hold the lock until this process exits", out)
        self.assertIn("no post-release probe was run", out)
        self.assertIn("LOCK_FD_CLOSE_CALLS=1", out, "a failed close must not be retried")
        self.assertIn("HELPER_FD_OPEN=1", out, "the state is reported as it is: still open")
        self.assertFree("the lock is released when the helper process exits")

    def test_probe_raises_after_opening(self):
        proc, rc = self.faulty(raise_once_in_phase="probe_after_open")
        out = self.assertFailedNotCompleted(proc)
        self.assertEqual(rc, 72, out)
        self.assertIn("post-release probe failed unexpectedly", out)
        self.assertFree("the probe descriptor must have been closed")

    def test_probe_close_fails(self):
        proc, rc = self.faulty("probe_close")
        out = self.assertFailedNotCompleted(proc)
        self.assertEqual(rc, 72, out)
        self.assertIn("closing the probe descriptor failed", out)
        self.assertIn("not retried", out)
        self.assertFree()

    def test_probe_cannot_reopen_the_path(self):
        proc, rc = self.faulty("probe_open")
        out = self.assertFailedNotCompleted(proc)
        self.assertEqual(rc, 74, out)
        self.assertIn("cannot reopen the lock path after release", out)

    def test_nothing_is_released_while_a_child_runs_even_if_verification_raises(self):
        base = self.base("fin")
        proc = self.driver({"command": child_command(base, "none"), "fault": "verify"})
        wait_until(lambda: os.path.exists(base + ".ready"))
        time.sleep(0.5)
        self.assertTrue(proc.running())
        self.assertBlocked("finalization must not start while the command runs")
        self.release(base)
        self.assertEqual(proc.wait_exit(), 72, proc.output())
        self.assertNoCompleted(proc)
        self.assertFree()


class AbandonmentDescriptorTests(Base):
    def test_helper_keeps_its_own_descriptor_open_when_it_abandons_supervision(self):
        base = self.base("own")
        proc = self.driver({"command": child_command(base, "none"), "raise_always_in_phase": "supervising"})
        self.assertEqual(proc.wait_exit(timeout=20), 77, proc.output())
        out = proc.output()
        self.assertIn("HELPER_FD_OPEN=1", out, "abandon() must not close the helper's descriptor")
        self.assertNoCompleted(proc)
        self.assertBlocked("the child's inherited descriptor still holds the lock")
        self.release(base)
        self.wait_free()

    def test_abandonment_after_a_failed_command_exits_77_and_keeps_both_reasons(self):
        self.assertEqual(self.mod.PRIORITY[0], 77, "77 must come first in PRIORITY")
        proc = self.driver({"command": ["bash", "-c", "exit 3"], "raise_after_exit": True})
        rc = proc.wait_exit(timeout=20)
        out = proc.output()
        self.assertEqual(rc, 77, out)  # abandonment outranks 70 (command failed)
        self.assertIn("command exited with status 3", out)
        self.assertIn("supervision failed repeatedly", out)
        self.assertEqual(out.count("INTERNAL ERROR"), self.mod.MAX_SUPERVISION_FAILURES, out)
        self.assertIn("HELPER_FD_OPEN=1", out)
        self.assertNoCompleted(proc)


class PreSpawnRobustnessTests(Base):
    def assertContained(self, proc, rc, code=72):
        out = proc.output()
        self.assertEqual(rc, code, out)
        self.assertIn("MAINTENANCE_RESULT=FAILED", out)
        self.assertNotIn("Traceback", out)
        self.assertNoCompleted(proc)
        self.assertNotIn("COMMAND_PID", out, "no command may start after a pre-spawn failure")
        return out

    def test_probe_raises_runtime_error(self):
        proc = self.driver({"command": ["true"], "probe_raises": "RuntimeError"})
        out = self.assertContained(proc, proc.wait_exit(timeout=20))
        self.assertIn("unexpected internal error: RuntimeError", out)
        self.assertIn("HELPER_FD_OPEN=0", out, "the normal finishing sequence ran")
        self.assertFree()

    def test_probe_times_out(self):
        proc = self.driver({"command": ["true"], "probe_raises": "TimeoutExpired"})
        out = self.assertContained(proc, proc.wait_exit(timeout=20))
        self.assertIn("TimeoutExpired", out)
        self.assertFree()

    def test_probe_oserror(self):
        proc = self.driver({"command": ["true"], "probe_raises": "OSError"})
        out = self.assertContained(proc, proc.wait_exit(timeout=20))
        self.assertIn("OSError", out)
        self.assertFree()

    def test_pre_spawn_reap_failure_keeps_the_descriptor_and_reports(self):
        proc = self.driver({"command": ["true"], "fault": "reap"})
        out = self.assertContained(proc, proc.wait_exit(timeout=20))
        self.assertIn("could not confirm that no child process remains", out)
        self.assertIn("HELPER_FD_OPEN=1", out, "the descriptor must be left open when children cannot be ruled out")
        self.assertFree("released when the helper process exits")

    def test_close_failure_in_the_abort_branch_is_reported_not_raised(self):
        # the lock grows between lstat and open: validation of the opened descriptor fails (fd is open)
        proc = self.driver({"command": ["true"], "fault": "abort_close", "grow_before_open": True})
        rc = proc.wait_exit(timeout=20)
        out = proc.output()
        self.assertEqual(rc, 72, out)
        self.assertIn("MAINTENANCE_RESULT=FAILED", out)
        self.assertIn("closing the lock descriptor failed", out)
        self.assertIn("size is 1, expected 0", out)
        self.assertNotIn("Traceback", out)


def sleep_until(predicate, timeout=15.0):
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        if predicate():
            return True
        time.sleep(0.01)
    return False


def zombie(pid):
    try:
        with open("/proc/%d/stat" % pid) as f:
            data = f.read()
    except OSError:
        return False
    return data[data.rindex(")") + 2:].split()[0] == "Z"


def driver_main(spec):
    mod = load_helper()
    work = spec["work"]
    cfg = mod.Config(spec["lock"], spec.get("command", ["true"]), spec.get("wait", 10.0),
                     spec["owner"], spec["group"], 0o644)
    captured = []     # the Runner (first phase call), to inspect its descriptor afterwards
    close_calls = []  # every os.close() of the helper's lock descriptor
    state = {"lock_closed": False, "in_probe": False, "exited": False}
    fault = spec.get("fault")
    real_close, real_open = os.close, os.open

    def faulty_close(fd):
        runner = captured[0] if captured else None
        if runner is not None and fd == runner.fd and runner.fd is not None:
            close_calls.append(fd)
            if fault in ("close_ambiguous", "abort_close"):
                raise OSError(errno.EIO, "simulated I/O error on close (descriptor left open)")
            real_close(fd)
            state["lock_closed"] = True
            if fault == "close_after":
                raise OSError(errno.EIO, "simulated I/O error on close (descriptor closed)")
            return None
        if fault == "probe_close" and state["in_probe"]:
            real_close(fd)
            raise OSError(errno.EIO, "simulated I/O error closing the probe descriptor")
        return real_close(fd)

    def faulty_open(path, flags, *a, **k):
        if fault == "probe_open" and state["lock_closed"] and path == spec["lock"]:
            raise OSError(errno.EIO, "simulated I/O error reopening the lock path")
        return real_open(path, flags, *a, **k)

    if fault in ("close_after", "close_ambiguous", "probe_close", "abort_close"):
        os.close = faulty_close
    if fault == "probe_open":
        os.open = faulty_open
        os.close = faulty_close
    if fault == "reap":
        def broken_reap():
            raise OSError(errno.EIO, "simulated waitpid failure")
        mod.reap_nonblocking = broken_reap
    if fault == "verify":
        def broken_verify(self):
            raise RuntimeError("simulated verification failure")
        mod.Runner.verify_held = broken_verify

    def swap(kind):
        lock = spec["lock"]
        if kind == "regular":
            other = os.path.join(work, "swap.lock")
            fd = real_open(other, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o644)
            real_close(fd)
            os.rename(other, lock)
        else:
            os.rename(lock, lock + ".orig")
            os.mkfifo(lock)

    kept = []  # keep the Popen objects alive: their __del__ must not reap children for us
    made = {}

    def raise_signals(names):
        for name in names or []:
            signal.raise_signal(getattr(signal, name))

    def make_child(tag, modes, fd, env):
        base = os.path.join(work, tag)
        env = dict(env or os.environ, MAINT_LOCK_FD=str(fd))
        p = subprocess.Popen(child_command(base, modes), pass_fds=(fd,), start_new_session=True, env=env)
        kept.append(p)
        made[tag] = p.pid
        print("CHILD tag=%s pid=%d" % (tag, p.pid), flush=True)
        sleep_until(lambda: os.path.exists(base + ".ready"))
        return p

    class H(mod.Hooks):
        waited = False

        def probe(self, path):
            raise_signals(spec.get("signals_in_probe"))
            if spec.get("probe_raises"):
                raise {"RuntimeError": RuntimeError("simulated probe failure"),
                       "TimeoutExpired": subprocess.TimeoutExpired(["probe"], 30),
                       "OSError": OSError(errno.EMFILE, "simulated: too many open files")}[spec["probe_raises"]]
            return mod.competitor_probe(path)

        def list_children(self):
            return None if spec.get("no_list") else mod.list_children_proc()

        raised_once = False

        def phase(self, name, runner):
            if not captured:
                captured.append(runner)
            if name == "probe_after_open":
                state["in_probe"] = True
            sw = spec.get("swap_at_phase")
            if sw and name == sw["phase"]:
                swap(sw["kind"])
            if name == "command_exited":
                state["exited"] = True
                if spec.get("raise_after_exit"):
                    raise RuntimeError("simulated supervision failure after the leader exited")
            if name == "supervising" and state["exited"] and spec.get("raise_after_exit"):
                raise RuntimeError("simulated supervision failure after the leader exited")
            if name == "before_open" and spec.get("grow_before_open"):
                gfd = real_open(spec["lock"], os.O_WRONLY | os.O_APPEND)
                os.write(gfd, b"x")
                real_close(gfd)
            if name == "before_open" and spec.get("fifo_before_open"):
                os.rename(spec["lock"], spec["lock"] + ".orig")
                os.mkfifo(spec["lock"])
            raise_signals((spec.get("signals_at_phase") or {}).get(name))
            if name == spec.get("raise_always_in_phase"):
                raise RuntimeError("simulated persistent supervision failure")
            if name == spec.get("raise_once_in_phase") and not self.raised_once:
                self.raised_once = True
                raise RuntimeError("simulated one-time supervision failure")
            if name == "waiting" and not self.waited:
                self.waited = True
                raise_signals(spec.get("signals_when_waiting"))
            if name == "probed":
                for c in spec.get("pre_children", []):
                    make_child(c["tag"], c["modes"], runner.fd, None)
                for tag in spec.get("wait_zombie", []):
                    if tag in made:
                        sleep_until(lambda: zombie(made[tag]))
            if name == "before_spawn":
                raise_signals(spec.get("signals_at_before_spawn"))
            if name == "before_spawn" and spec.get("replace_lock_before_spawn"):
                os.rename(spec["replace_lock_before_spawn"], spec["lock"])
            if name == "enumerated" and spec.get("enumerate_release") in made:
                tag = spec["enumerate_release"]
                open(os.path.join(work, tag + ".rel"), "w").close()
                sleep_until(lambda: zombie(made[tag]))

        def spawn(self, command, **kw):
            raise_signals(spec.get("signals_before_spawn"))
            fd = kw["pass_fds"][0]
            for c in spec.get("children", []):
                make_child(c["tag"], c["modes"], fd, kw.get("env"))
            for tag in spec.get("wait_zombie", []):
                if tag in made:
                    sleep_until(lambda: zombie(made[tag]))
            if spec.get("fail_spawn") == "EAGAIN":
                raise OSError(errno.EAGAIN, "simulated fork failure")
            if spec.get("raise_after_children"):
                raise RuntimeError("simulated failure after the child was created")
            proc = subprocess.Popen(command, **kw)
            raise_signals(spec.get("signals_after_spawn"))
            return proc

    if spec.get("ignore_sigchld"):
        signal.signal(signal.SIGCHLD, signal.SIG_IGN)
    rc = mod.run(cfg, H())
    if captured:  # the helper's own descriptor, inspected immediately before the driver returns
        fdnum = captured[0].fd
        try:
            open_now = fdnum is not None and bool(os.fstat(fdnum))
        except OSError:
            open_now = False
        print("HELPER_FD_OPEN=%d" % (1 if open_now else 0), flush=True)
        print("LOCK_FD_CLOSE_CALLS=%d" % len(close_calls), flush=True)
    if spec.get("check_children_after"):
        try:
            os.waitpid(-1, os.WNOHANG)
            print("CHILDREN_LEFT=1", flush=True)
        except ChildProcessError:
            print("CHILDREN_LEFT=0", flush=True)
    sys.exit(rc)


def f8_main():
    """100 failing Popen calls on this interpreter: none may leave a child."""
    print("PYTHON %s" % sys.version.replace("\n", " "), flush=True)
    work = tempfile.mkdtemp(prefix="f8-")
    plain = os.path.join(work, "plain")
    open(plain, "w").close()
    os.chmod(plain, 0o644)
    kinds = ["/nonexistent/x", plain, work, os.path.join(work, "missing", "x")]
    r, w = os.pipe()
    for i in range(100):
        target = kinds[i % len(kinds)]
        try:
            subprocess.Popen([target], pass_fds=(r,), start_new_session=True, close_fds=True)
        except OSError:
            pass
        else:
            print("F8 FAIL: spawn of %r unexpectedly worked" % target)
            sys.exit(1)
        try:
            pid, _ = os.waitpid(-1, os.WNOHANG)
        except ChildProcessError:
            continue
        print("F8 FAIL: a child remained after a failed spawn (pid %s)" % pid)
        sys.exit(1)
    shutil.rmtree(work, ignore_errors=True)
    print("F8 ok: 100 failed spawns, no child left", flush=True)


if __name__ == "__main__":
    if len(sys.argv) > 2 and sys.argv[1] == "--driver":
        driver_main(json.loads(sys.argv[2]))
    elif len(sys.argv) > 1 and sys.argv[1] == "--f8":
        f8_main()
    else:
        unittest.main()
