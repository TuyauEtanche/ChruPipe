#!/usr/bin/env python3
"""
maintenance-lock.py

Holds the auto-update lock (.git/chrupipe-autoupdate.lock) while ONE reviewed,
foreground maintenance command runs, so no update can start in the meantime.
chrupipe-autoupdate.sh and chrupipe-rollback.sh take the same lock with
`flock -n`; while this helper holds it they skip (or refuse) and do nothing.

  python3 -I maintenance-lock.py --lock /path/to/repo/.git/chrupipe-autoupdate.lock \\
      --expect-owner deploy --expect-group deploy --expect-mode 644 \\
      [--expect-inode N] [--wait 1200] -- /path/to/maintenance-script.sh

Rules it keeps:
  * The lock file is never created, truncated, replaced, chown'ed or chmod'ed.
    It is opened O_WRONLY|O_APPEND|O_NOFOLLOW (no O_CREAT, no O_TRUNC) and never
    written to. Missing file: abort.
  * The command is started with the SAME open file description (pass_fds), in its
    own session. If this helper is killed (even SIGKILL), the command still holds
    the lock until it, and anything that inherited the descriptor, has exited.
  * LOCK_UN is never called. The lock is released only by closing descriptors,
    so it cannot be dropped while any child may still hold the descriptor.
  * Termination signals (SIGTERM, SIGINT, SIGHUP) are only RECORDED by the signal
    handlers. The main flow forwards them, once per distinct signal, in arrival
    order, only to the command's process group (or to a positively identified
    partial child). A signal that arrives before the command exists prevents it
    from starting (exit 73). The helper never sends SIGKILL.
  * Only ChildProcessError from waitpid(-1) shows that no direct children remain.
    Reaping one child never ends the wait while another may still be running.
  * Before closing, the descriptor AND the path are verified (same device and
    inode, owner, group, mode, link count and size). The modification time is
    deliberately NOT compared: chrupipe-autoupdate.sh and chrupipe-rollback.sh open
    the lock with `exec 9>` (O_TRUNC), which bumps it on every tick even though
    their flock -n fails. For the same reason the lock file must be EMPTY at
    start (those scripts never write to it, so any content is anomalous and a
    later truncation would change its size). After closing, a fresh open of the
    path is probed to show the lock is free; if it is held then, by another
    process (a descendant of the command, or an update/rollback that started
    after the release), that is reported.
  * The last line is MAINTENANCE_RESULT=COMPLETED only if everything held;
    otherwise MAINTENANCE_RESULT=FAILED:<reasons>.

Exit codes:
  0 completed      64 usage         65 lock file missing   66 validation failed
  67 wait timeout  68 lock ineffective   69 lock file metadata changed
  70 command failed   71 a descendant still holds the lock after the command
  72 internal error / unexpected child before spawn   73 signal before command start
  74 lock path replaced or removed   75 spawn failed (no command ran)
  76 spawn raised but a child existed (the command may have run)
  77 supervision was abandoned: the command may still be running and the lock may
     still be held through its inherited descriptor (nothing was verified or probed)
  When several apply, the exit code is the first of: 77, 74, 69, 76, 75, 70, 71,
  otherwise the first reason in order. All reasons stay in the result line.

Linux only (flock, /proc). Standard library only.
"""

import argparse
import errno
import grp
import os
import pwd
import signal
import stat
import subprocess
import sys
import time

try:
    import fcntl
except ImportError:  # not Linux; the helper only runs on the server
    fcntl = None

EXIT_OK = 0
EXIT_USAGE = 64
EXIT_MISSING = 65
EXIT_INVALID = 66
EXIT_TIMEOUT = 67
EXIT_INEFFECTIVE = 68
EXIT_METADATA = 69
EXIT_COMMAND_FAILED = 70
EXIT_DESCENDANT = 71
EXIT_INTERNAL = 72
EXIT_SIGNALLED = 73
EXIT_PATH_REPLACED = 74
EXIT_SPAWN_FAILED = 75
EXIT_SPAWN_PARTIAL = 76
EXIT_ABANDONED = 77

# When several things failed, the exit code is the first of these that applies
PRIORITY = [EXIT_ABANDONED, EXIT_PATH_REPLACED, EXIT_METADATA, EXIT_SPAWN_PARTIAL,
            EXIT_SPAWN_FAILED, EXIT_COMMAND_FAILED, EXIT_DESCENDANT]

# Exceptions tolerated while supervising a running command before the helper gives up
MAX_SUPERVISION_FAILURES = 5

TERMINATION_SIGNALS = (signal.SIGTERM, signal.SIGINT, signal.SIGHUP)
# st_mtime_ns is intentionally absent (see the module docstring)
SNAPSHOT_FIELDS = ("st_dev", "st_ino", "st_uid", "st_gid", "st_mode",
                   "st_size", "st_nlink")

# Run in a separate interpreter: an independent open + non-blocking exclusive
# lock attempt on the lock file. Exit 10 = would block (the lock is held),
# 0 = it got the lock, anything else = it could not even try.
PROBE_CODE = r"""
import errno, fcntl, os, sys
try:
    # O_NONBLOCK: opening a FIFO for writing must fail (ENXIO), never wait for a reader
    fd = os.open(sys.argv[1], os.O_WRONLY | os.O_APPEND | os.O_NOFOLLOW | os.O_NONBLOCK)
except OSError:
    sys.exit(20)
try:
    fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
except OSError as e:
    sys.exit(10 if e.errno in (errno.EAGAIN, errno.EWOULDBLOCK, errno.EACCES) else 21)
sys.exit(0)
"""


class Abort(Exception):
    def __init__(self, code, message):
        Exception.__init__(self, message)
        self.code = code
        self.message = message


class Config(object):
    def __init__(self, lock, command, wait=1200.0, expect_owner=None,
                 expect_group=None, expect_mode=None, expect_inode=None):
        self.lock = lock
        self.command = list(command)
        self.wait = wait
        self.expect_owner = expect_owner
        self.expect_group = expect_group
        self.expect_mode = expect_mode
        self.expect_inode = expect_inode


# ---------------------------------------------------------------- helpers

def signal_name(signum):
    try:
        return signal.Signals(signum).name
    except ValueError:
        return str(signum)


def snapshot(st):
    return tuple(getattr(st, f) for f in SNAPSHOT_FIELDS)


def snapshot_diff(a, b):
    return [f for f, x, y in zip(SNAPSHOT_FIELDS, a, b) if x != y]


def owner_name(uid):
    try:
        return pwd.getpwuid(uid).pw_name
    except KeyError:
        return str(uid)


def group_name(gid):
    try:
        return grp.getgrgid(gid).gr_name
    except KeyError:
        return str(gid)


def open_flags():
    nofollow = getattr(os, "O_NOFOLLOW", None)
    if nofollow is None:
        raise Abort(EXIT_INVALID, "O_NOFOLLOW is not available here; refusing to open the lock file")
    # No O_CREAT, no O_TRUNC. (os.open also makes the descriptor close-on-exec.)
    # O_NONBLOCK: if the path is swapped for a FIFO between lstat and open, the open
    # fails with ENXIO instead of blocking forever. It changes nothing for a regular
    # file; the helper clears it again on the validated descriptor (open_lock_file).
    return (os.O_WRONLY | os.O_APPEND | nofollow | getattr(os, "O_CLOEXEC", 0)
            | getattr(os, "O_NONBLOCK", 0))


def validate_stat(st, cfg):
    """Problems with the lock file's type, ownership, permissions and inode."""
    problems = []
    if not stat.S_ISREG(st.st_mode):
        problems.append("not a regular file")
    if st.st_nlink != 1:
        problems.append("link count is %d, expected 1" % st.st_nlink)
    if st.st_size != 0:
        problems.append("size is %d, expected 0 (the update scripts never write to the lock file)" % st.st_size)
    mode = stat.S_IMODE(st.st_mode)
    if mode & 0o002:
        problems.append("world-writable (mode %o)" % mode)
    if cfg.expect_owner is not None and owner_name(st.st_uid) != cfg.expect_owner \
            and str(st.st_uid) != cfg.expect_owner:
        problems.append("owner is %s, expected %s" % (owner_name(st.st_uid), cfg.expect_owner))
    if cfg.expect_group is not None and group_name(st.st_gid) != cfg.expect_group \
            and str(st.st_gid) != cfg.expect_group:
        problems.append("group is %s, expected %s" % (group_name(st.st_gid), cfg.expect_group))
    if cfg.expect_mode is not None and mode != cfg.expect_mode:
        problems.append("mode is %o, expected %o" % (mode, cfg.expect_mode))
    if cfg.expect_inode is not None and st.st_ino != cfg.expect_inode:
        problems.append("inode is %d, expected %d" % (st.st_ino, cfg.expect_inode))
    return problems


def competitor_probe(path):
    """'blocked' (good), 'acquired' (the lock is NOT effective) or 'error:<n>'."""
    result = subprocess.run([sys.executable, "-I", "-c", PROBE_CODE, path],
                            stdin=subprocess.DEVNULL, timeout=30)
    if result.returncode == 10:
        return "blocked"
    if result.returncode == 0:
        return "acquired"
    return "error:%d" % result.returncode


def list_children_proc():
    """
    Direct children of this process, from /proc/self/task/*/children, or None if
    that cannot be established with confidence. None means: do not signal.
    The listing is only reliable while this (single-threaded) process is not
    forking, which is the case here. Each pid is cross-checked: its parent in
    /proc/<pid>/stat must be this process.
    """
    me = os.getpid()
    pids = set()
    try:
        for tid in os.listdir("/proc/self/task"):
            with open("/proc/self/task/%s/children" % tid) as f:
                for token in f.read().split():
                    pids.add(int(token))
        for pid in pids:
            with open("/proc/%d/stat" % pid) as f:
                data = f.read()
            ppid = int(data[data.rindex(")") + 2:].split()[1])
            if ppid != me:
                return None
    except (OSError, ValueError, IndexError):
        return None
    return sorted(pids)


def reap_nonblocking():
    """
    Reaps every child that has already exited. Returns (reaped, live):
      ChildProcessError -> live False: no waitable children remain (the only
                           proof that there are none)
      (0, 0)            -> live True: at least one child is still running
      positive pid      -> recorded, and the loop CONTINUES
    """
    reaped = []
    while True:
        try:
            pid, status = os.waitpid(-1, os.WNOHANG)
        except ChildProcessError:
            return reaped, False
        if pid == 0:
            return reaped, True
        reaped.append((pid, status))


class Hooks(object):
    """Seams for the tests; the command-line tool uses these defaults."""

    def spawn(self, command, **kwargs):
        return subprocess.Popen(command, **kwargs)

    def probe(self, path):
        return competitor_probe(path)

    def list_children(self):
        return list_children_proc()

    def phase(self, name, runner):
        pass


# ----------------------------------------------------------------- runner

class Runner(object):
    def __init__(self, cfg, hooks, out):
        self.cfg = cfg
        self.hooks = hooks
        self.out = out
        self.fd = None
        self.snap = None
        self.locked = False
        self.pending = []          # signal numbers, in arrival order (may repeat)
        self.forwarded = set()     # distinct signal numbers already forwarded
        self.last_listing = None
        self.last_progress = time.monotonic()
        self.unavailable_noted = False
        self.proc = None           # the command's Popen, once spawned

    # -- output
    def say(self, text):
        # A closed or broken output pipe must never stop the supervision of a command
        # that holds the lock, so output errors are swallowed.
        try:
            self.out.write(text + "\n")
            self.out.flush()
        except (OSError, ValueError):
            pass

    # -- signals
    def record(self, signum, frame):
        self.pending.append(signum)

    def distinct_pending(self):
        seen, ordered = set(), []
        for s in self.pending:
            if s not in seen:
                seen.add(s)
                ordered.append(s)
        return ordered

    def new_signals(self):
        return [s for s in self.distinct_pending() if s not in self.forwarded]

    def signals_text(self):
        return ",".join(signal_name(s) for s in self.pending)

    def forward_to_group(self, pgid):
        """Forward each distinct recorded signal once to the command's group."""
        for signum in self.new_signals():
            try:
                os.killpg(pgid, signum)
                self.say("FORWARDED %s to process group %d" % (signal_name(signum), pgid))
            except ProcessLookupError:
                self.say("FORWARDED %s: process group %d already gone" % (signal_name(signum), pgid))
            self.forwarded.add(signum)

    def forward_to_children(self):
        """
        Forward to positively identified direct children only (list, then signal,
        with no reaping in between, so a pid cannot be recycled meanwhile).
        If identification is uncertain, signal nothing and keep waiting.
        """
        fresh = self.new_signals()
        if not fresh:
            return
        pids = self.hooks.list_children()
        self.last_listing = pids
        self.hooks.phase("enumerated", self)
        if not pids:
            if not self.unavailable_noted:
                self.say("Child identification unavailable or empty: waiting without signaling")
                self.unavailable_noted = True
            return
        for signum in fresh:
            for pid in pids:
                try:
                    if os.getpgid(pid) == pid:
                        os.killpg(pid, signum)
                        where = "process group %d" % pid
                    else:
                        os.kill(pid, signum)
                        where = "pid %d" % pid
                    self.say("FORWARDED %s to partial child %s" % (signal_name(signum), where))
                except ProcessLookupError:
                    pass
            self.forwarded.add(signum)

    # -- children
    def drain(self, signal_mode):
        """
        Waits until waitpid(-1) raises ChildProcessError. Returns (reaped, saw_live).
        With signal_mode, pending signals go to identified children first.
        """
        reaped_all, saw_live = [], False
        while True:
            if signal_mode:
                self.forward_to_children()
            reaped, live = reap_nonblocking()
            for pid, status in reaped:
                self.say("REAPED pid=%d status=%d" % (pid, status))
            reaped_all.extend(reaped)
            if not live:
                return reaped_all, saw_live
            saw_live = True
            now = time.monotonic()
            if now - self.last_progress >= 30:
                self.say("Waiting for child process(es) before releasing the lock")
                self.last_progress = now
            time.sleep(0.1)

    # -- verification
    def verify_held(self):
        """(code, message) problems with the descriptor and the path; lock still held."""
        problems = []
        try:
            now = snapshot(os.fstat(self.fd))
            changed = snapshot_diff(self.snap, now)
            if changed:
                problems.append((EXIT_METADATA, "lock file metadata changed: " + ", ".join(changed)))
        except OSError as e:
            problems.append((EXIT_METADATA, "cannot fstat the lock descriptor: %s" % e))
        problems.extend(self.verify_path())
        return problems

    def verify_path(self):
        try:
            st = os.lstat(self.cfg.lock)
        except FileNotFoundError:
            return [(EXIT_PATH_REPLACED, "lock path was removed")]
        except OSError as e:
            return [(EXIT_PATH_REPLACED, "cannot lstat the lock path: %s" % e)]
        if stat.S_ISLNK(st.st_mode):
            return [(EXIT_PATH_REPLACED, "lock path was replaced by a symlink")]
        if (st.st_dev, st.st_ino) != (self.snap[0], self.snap[1]):
            return [(EXIT_PATH_REPLACED, "lock path now refers to a different file (replaced)")]
        if not stat.S_ISREG(st.st_mode):
            return [(EXIT_PATH_REPLACED, "lock path is no longer a regular file")]
        return []

    def fd_state(self, fd, ident):
        """
        What can be established about a descriptor after a failed close, WITHOUT retrying it:
        'closed' (fstat says EBADF, or the number now names a different file), 'open' (it still
        names the file with identity ident = (dev, ino)) or 'unknown'.
        """
        try:
            st = os.fstat(fd)
        except OSError as e:
            return "closed" if e.errno == errno.EBADF else "unknown"
        if ident is None:
            return "unknown"
        return "open" if (st.st_dev, st.st_ino) == ident else "closed"

    def post_release_probe(self):
        """
        After closing our descriptor: the lock must be free and the path unchanged.
        Sequence: open the path, compare the descriptor's file with the original, try a
        non-blocking exclusive flock, then look at the PATH once more (lstat: exists, not a
        symlink, regular file, same device and inode). Only after that is the probe
        descriptor closed (closing releases anything the probe took). Never raises.
        Observation boundary: the last path check happens before the probe descriptor is
        closed and before the result is printed; a replacement made after that instant is
        not observable by this helper.
        """
        try:
            fd = os.open(self.cfg.lock, open_flags())
        except OSError as e:
            what = " (replaced by a FIFO?)" if e.errno == errno.ENXIO else ""
            return [(EXIT_PATH_REPLACED, "cannot reopen the lock path after release%s: %s" % (what, e))]
        problems = []
        ident = None
        try:
            st = os.fstat(fd)
            ident = (st.st_dev, st.st_ino)
            if ident != (self.snap[0], self.snap[1]):
                problems.append((EXIT_PATH_REPLACED, "after release the lock path is a different file"))
            self.hooks.phase("probe_after_open", self)
            try:
                fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except OSError as e:
                if e.errno in (errno.EAGAIN, errno.EWOULDBLOCK, errno.EACCES):
                    problems.append((EXIT_DESCENDANT,
                                     "the lock is held by another process after the command: a descendant of "
                                     "the command, or an update/rollback that started after the release"))
                else:
                    problems.append((EXIT_DESCENDANT, "post-release lock probe failed: %s" % e))
            self.hooks.phase("probe_after_flock", self)
            # Final pathname check: the file we just probed must still be what the path names.
            if not any(code == EXIT_PATH_REPLACED for code, _ in problems):
                problems.extend(self.verify_path())
        except Exception as e:  # noqa: BLE001 - never escape; report instead
            problems.append((EXIT_INTERNAL, "post-release probe failed unexpectedly: %s: %s" % (
                type(e).__name__, e)))
        finally:
            try:
                os.close(fd)
            except Exception as e:  # noqa: BLE001 - never retried: the state is established below
                problems.append((EXIT_INTERNAL,
                                 "closing the probe descriptor failed (%s: %s); not retried; its state: %s; "
                                 "if it is still open, anything it holds is released when this process exits"
                                 % (type(e).__name__, e, self.fd_state(fd, ident))))
        return problems

    # -- ending
    def report(self, reasons):
        if self.pending:
            self.say("SIGNALS_RECEIVED=" + self.signals_text())
        if not reasons:
            self.say("MAINTENANCE_RESULT=COMPLETED")
            return EXIT_OK
        self.say("MAINTENANCE_RESULT=FAILED:" + "; ".join(m for _, m in reasons))
        codes = [c for c, _ in reasons]
        for code in PRIORITY:
            if code in codes:
                return code
        return codes[0]

    def finish(self, reasons, checks=True):
        """
        Verify while holding, close the descriptor, probe, then report. Unexpected errors in
        any step become failure reasons (never COMPLETED, never an escaping exception).
        A failed close is not retried: its state is established with fstat, the probe runs
        only when the descriptor is known to be closed, and otherwise the report says that
        the lock may stay held until this process exits.
        """
        reasons = list(reasons)
        if self.fd is not None:
            if self.locked and checks:
                try:
                    reasons.extend(self.verify_held())
                except Exception as e:  # noqa: BLE001
                    reasons.append((EXIT_INTERNAL, "verification failed unexpectedly: %s: %s" % (
                        type(e).__name__, e)))
            fd = self.fd
            ident = (self.snap[0], self.snap[1]) if self.snap else None
            closed = False
            try:
                os.close(fd)  # never LOCK_UN: only closing releases the lock
                closed = True
            except Exception as e:  # noqa: BLE001
                state = self.fd_state(fd, ident)
                closed = state == "closed"
                reasons.append((EXIT_INTERNAL,
                                "closing the lock descriptor failed (%s: %s); not retried; its state: %s%s" % (
                                    type(e).__name__, e, state,
                                    "" if closed else "; the helper's descriptor may still hold the lock until "
                                    "this process exits, and no post-release probe was run")))
            if closed:
                self.fd = None
                if self.locked and checks:
                    try:
                        reasons.extend(self.post_release_probe())
                    except Exception as e:  # noqa: BLE001
                        reasons.append((EXIT_INTERNAL, "post-release probe failed unexpectedly: %s: %s" % (
                            type(e).__name__, e)))
        try:
            return self.report(reasons)
        except Exception:  # noqa: BLE001 - last resort: the exit code still says FAILED
            return EXIT_INTERNAL  # never 0 after an unexpected failure

    # -- the whole run
    def run(self):
        """Never raises: anything unexpected becomes a FAILED line and a nonzero exit code."""
        try:
            return self.run_checked()
        except Exception as e:  # noqa: BLE001
            return self.internal_failure(e)

    def internal_failure(self, exc):
        text = "unexpected internal error: %s: %s" % (type(exc).__name__, exc)
        self.say("INTERNAL ERROR: " + text)
        if self.proc is not None:
            # A command was started and supervision itself should have contained this:
            # fail closed (descriptor kept open, nothing verified, nothing probed).
            return self.abandon(self.proc, [(EXIT_INTERNAL, text)])
        # No command was ever started. Only ChildProcessError shows that no child remains
        # (a child could only be an unexpected one); then the normal finishing sequence is safe.
        try:
            self.drain(signal_mode=False)
        except Exception as e:  # noqa: BLE001
            return self.report([(EXIT_INTERNAL, text),
                                (EXIT_INTERNAL, "could not confirm that no child process remains (%s: %s); the "
                                 "lock descriptor was left open (it is released when this process exits)"
                                 % (type(e).__name__, e))])
        return self.finish([(EXIT_INTERNAL, text)])

    def run_checked(self):
        cfg = self.cfg
        if fcntl is None:
            return self.report([(EXIT_USAGE, "this helper needs Linux (fcntl)")])
        try:
            self.open_lock_file()
        except Abort as a:
            reasons = [(a.code, a.message)]
            if self.fd is not None:
                try:
                    os.close(self.fd)  # never retried
                    self.fd = None
                except Exception as e:  # noqa: BLE001
                    reasons.insert(0, (EXIT_INTERNAL, "closing the lock descriptor failed (%s: %s); not "
                                       "retried; it is released when this process exits" % (type(e).__name__, e)))
            return self.report(reasons)

        self.say("LOCK path=%s inode=%d owner=%s group=%s mode=%o nlink=%d" % (
            cfg.lock, self.snap[1], owner_name(self.snap[2]), group_name(self.snap[3]),
            stat.S_IMODE(self.snap[4]), self.snap[6]))

        deadline = time.monotonic() + cfg.wait
        last_note = time.monotonic()
        while True:
            if self.pending:
                return self.finish([(EXIT_SIGNALLED, "terminated by signal before the command started")])
            try:
                fcntl.flock(self.fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
                self.locked = True
                break
            except OSError as e:
                if e.errno not in (errno.EAGAIN, errno.EWOULDBLOCK, errno.EACCES):
                    return self.finish([(EXIT_INTERNAL, "flock failed: %s" % e)])
            if time.monotonic() >= deadline:
                return self.finish([(EXIT_TIMEOUT, "timed out waiting for the running update; nothing was touched")])
            if time.monotonic() - last_note >= 30:
                self.say("Waiting for the running update to finish (not touching it)")
                last_note = time.monotonic()
            self.hooks.phase("waiting", self)
            time.sleep(0.25)

        self.hooks.phase("acquired", self)
        # The file must still be the one we opened (it may have been replaced while waiting)
        problems = self.verify_path()
        if problems:
            # We hold a lock on a file the path no longer names; nothing ran.
            return self.finish([(EXIT_INVALID, "lock file was replaced while waiting: "
                                 + "; ".join(m for _, m in problems))], checks=False)
        if self.pending:
            return self.finish([(EXIT_SIGNALLED, "terminated by signal before the command started")])

        outcome = self.hooks.probe(cfg.lock)
        if outcome != "blocked":
            return self.finish([(EXIT_INEFFECTIVE,
                                 "independent lock attempt was not refused (%s): the lock is not effective" % outcome)])
        self.hooks.phase("probed", self)
        if self.pending:
            return self.finish([(EXIT_SIGNALLED, "terminated by signal before the command started")])

        # Nothing else may be our child at this point (see drain)
        reaped, live = reap_nonblocking()
        if reaped or live:
            for pid, status in reaped:
                self.say("REAPED pid=%d status=%d" % (pid, status))
            self.say("Unexpected child process(es) before spawn; not spawning; waiting for them (no signals)")
            self.drain(signal_mode=False)
            return self.finish([(EXIT_INTERNAL, "unexpected child process(es) existed before spawn")])

        self.hooks.phase("before_spawn", self)
        if self.pending:
            return self.finish([(EXIT_SIGNALLED, "terminated by signal before the command started")])

        env = dict(os.environ)
        env["MAINT_LOCK_FD"] = str(self.fd)
        env["MAINT_LOCK_PATH"] = cfg.lock
        try:
            proc = self.hooks.spawn(cfg.command, pass_fds=(self.fd,), start_new_session=True,
                                    close_fds=True, env=env)
        except Exception as e:  # noqa: BLE001 - any failure to create the command
            return self.spawn_failed(e)
        self.proc = proc
        return self.supervise(proc)

    def open_lock_file(self):
        cfg = self.cfg
        try:
            st = os.lstat(cfg.lock)
        except FileNotFoundError:
            raise Abort(EXIT_MISSING, "lock file %s does not exist; refusing to create it" % cfg.lock)
        except OSError as e:
            raise Abort(EXIT_INVALID, "cannot stat the lock file: %s" % e)
        if stat.S_ISLNK(st.st_mode):
            raise Abort(EXIT_INVALID, "lock path is a symlink")
        problems = validate_stat(st, cfg)
        if problems:
            raise Abort(EXIT_INVALID, "lock file validation failed: " + "; ".join(problems))
        flags = open_flags()
        self.hooks.phase("before_open", self)
        try:
            self.fd = os.open(cfg.lock, flags)
        except FileNotFoundError:
            raise Abort(EXIT_MISSING, "lock file vanished before it could be opened")
        except OSError as e:
            if e.errno == errno.ELOOP:
                raise Abort(EXIT_INVALID, "lock path is a symlink")
            if e.errno == errno.ENXIO:
                raise Abort(EXIT_INVALID, "lock path was replaced by a FIFO (not a regular file)")
            raise Abort(EXIT_INVALID, "cannot open the lock file for locking: %s" % e)
        fst = os.fstat(self.fd)
        if (fst.st_dev, fst.st_ino) != (st.st_dev, st.st_ino):
            raise Abort(EXIT_INVALID, "the opened descriptor is not the file that was checked (replaced)")
        problems = validate_stat(fst, cfg)
        if problems:
            raise Abort(EXIT_INVALID, "lock file validation failed (descriptor): " + "; ".join(problems))
        # Validated regular file: drop O_NONBLOCK (a file-description flag, shared with the
        # command that inherits this descriptor). The other flags are kept as they are.
        try:
            fl = fcntl.fcntl(self.fd, fcntl.F_GETFL)
            fcntl.fcntl(self.fd, fcntl.F_SETFL, fl & ~os.O_NONBLOCK)
        except OSError as e:
            raise Abort(EXIT_INVALID, "cannot clear O_NONBLOCK on the lock descriptor: %s" % e)
        self.snap = snapshot(fst)

    def spawn_failed(self, exc):
        """Popen raised. A partial child might exist: keep the lock until none can."""
        reaped, saw_live = self.drain(signal_mode=True)
        had_child = bool(reaped) or saw_live
        text = "spawn failed: %s: %s" % (type(exc).__name__, exc)
        if had_child:
            text += "; a child process existed (the command may have run): %d reaped%s" % (
                len(reaped), ", live ones were waited for" if saw_live else "")
            return self.finish([(EXIT_SPAWN_PARTIAL, text)])
        return self.finish([(EXIT_SPAWN_FAILED, text + "; no command ran")])

    def supervise(self, proc):
        """
        Waits for the command leader, forwarding signals to its process group, then for
        every other direct child, then runs finish(). An exception here is recorded as a
        failure and supervision resumes (bounded: MAX_SUPERVISION_FAILURES in total).
        The descriptor is never closed, and no probe runs, while the command may be alive.
        """
        reasons = []
        failures = 0
        announced = False
        rc = None
        while True:
            try:
                self.hooks.phase("supervising", self)
                if not announced:
                    announced = True
                    self.say("COMMAND_PID=%d PGID=%d" % (proc.pid, proc.pid))
                    self.hooks.phase("spawned", self)
                if rc is None:
                    # Only while the leader is unreaped: its pid (= pgid) cannot have been reused
                    self.forward_to_group(proc.pid)
                    try:
                        rc = proc.wait(timeout=0.1)
                    except subprocess.TimeoutExpired:
                        continue
                    if rc > 0:
                        reasons.append((EXIT_COMMAND_FAILED, "command exited with status %d" % rc))
                    elif rc < 0:
                        reasons.append((EXIT_COMMAND_FAILED, "command was killed by %s" % signal_name(-rc)))
                    self.say("COMMAND_EXIT=%d" % rc)
                    self.hooks.phase("command_exited", self)
                # Anything else of ours still running? (returns only on ChildProcessError)
                self.drain(signal_mode=False)
                break
            except Exception as e:  # noqa: BLE001
                failures += 1
                if failures == 1:
                    reasons.append((EXIT_INTERNAL, "helper internal error after the command started (%s: %s)"
                                    % (type(e).__name__, e)))
                self.say("INTERNAL ERROR %d/%d while supervising (command pid %d): %s: %s" % (
                    failures, MAX_SUPERVISION_FAILURES, proc.pid, type(e).__name__, e))
                if failures >= MAX_SUPERVISION_FAILURES:
                    return self.abandon(proc, reasons)
                time.sleep(0.1)
        late = self.new_signals()
        if late:
            self.say("Signals received after the command ended were not forwarded (its process group "
                     "id may be reused): " + ",".join(signal_name(x) for x in late))
        return self.finish(reasons)

    def abandon(self, proc, reasons):
        """
        Supervision keeps failing. The descriptor is NOT closed here and nothing is
        verified or probed: the command may still be running. When this process exits,
        the lock stays held by the command's inherited descriptor (if it is still alive),
        and nothing will check the lock path or probe the lock afterwards.
        """
        reasons = list(reasons) + [(EXIT_ABANDONED,
                                    "supervision failed repeatedly; the command (pid %d) may still be running and "
                                    "the lock may remain held by its inherited descriptor; the helper is exiting "
                                    "WITHOUT verification or a post-release probe, so keep the maintenance units "
                                    "stopped and check the lock yourself" % proc.pid)]
        return self.report(reasons)  # 77 comes first in PRIORITY; every reason stays in the line


def run(cfg, hooks=None, out=None):
    """Runs one maintenance command under the lock. Returns the exit code."""
    out = out or sys.stdout
    runner = Runner(cfg, hooks or Hooks(), out)
    previous = {}
    for sig in TERMINATION_SIGNALS:
        previous[sig] = signal.signal(sig, runner.record)
    previous[signal.SIGCHLD] = signal.signal(signal.SIGCHLD, signal.SIG_DFL)
    try:
        return runner.run()
    finally:
        for sig, handler in previous.items():
            if handler is not None:  # None: a handler not installed from Python
                signal.signal(sig, handler)


def self_check():
    """For the maintenance script's first step: do we really hold the lock?"""
    fdv, path = os.environ.get("MAINT_LOCK_FD"), os.environ.get("MAINT_LOCK_PATH")
    if not fdv or not path:
        print("self-check: MAINT_LOCK_FD / MAINT_LOCK_PATH are not set")
        return 1
    try:
        fst = os.fstat(int(fdv))
        pst = os.lstat(path)
    except (OSError, ValueError) as e:
        print("self-check: %s" % e)
        return 1
    if (fst.st_dev, fst.st_ino) != (pst.st_dev, pst.st_ino) or stat.S_ISLNK(pst.st_mode):
        print("self-check: the inherited descriptor is not the lock file at that path")
        return 1
    if competitor_probe(path) != "blocked":
        print("self-check: an independent lock attempt was not refused; the lock is not held")
        return 1
    print("self-check: lock held")
    return 0


class Parser(argparse.ArgumentParser):
    def error(self, message):
        raise Abort(EXIT_USAGE, message)


def parse(argv):
    if "--" not in argv:
        raise Abort(EXIT_USAGE, "give the command after --")
    split = argv.index("--")
    head, command = argv[:split], argv[split + 1:]
    if not command:
        raise Abort(EXIT_USAGE, "no command after --")
    p = Parser(prog="maintenance-lock.py", add_help=False)
    p.add_argument("--lock", required=True)
    p.add_argument("--wait", type=float, default=1200.0)
    p.add_argument("--expect-owner", required=True)
    p.add_argument("--expect-group", required=True)
    p.add_argument("--expect-mode", required=True)
    p.add_argument("--expect-inode", type=int)
    args = p.parse_args(head)
    try:
        mode = int(args.expect_mode, 8)
    except ValueError:
        raise Abort(EXIT_USAGE, "--expect-mode must be octal, e.g. 644")
    return Config(args.lock, command, args.wait, args.expect_owner, args.expect_group,
                  mode, args.expect_inode)


def main(argv=None):
    argv = list(sys.argv[1:] if argv is None else argv)
    if argv[:1] == ["--self-check"]:
        return self_check()
    try:
        cfg = parse(argv)
    except Abort as a:
        print("MAINTENANCE_RESULT=FAILED:" + a.message)
        return a.code
    code = run(cfg)
    try:
        sys.stdout.flush()
    except (OSError, ValueError):
        # Output pipe is broken: keep our exit code (Python would otherwise exit 120 when
        # it fails to flush at shutdown) by pointing stdout at /dev/null.
        try:
            devnull = os.open(os.devnull, os.O_WRONLY)
            os.dup2(devnull, sys.stdout.fileno())
        except (OSError, ValueError):
            pass
    return code


if __name__ == "__main__":
    sys.exit(main())
