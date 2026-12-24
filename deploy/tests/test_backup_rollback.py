"""Runs the real chrupipe-autoupdate.sh and chrupipe-rollback.sh in a throwaway
Git repository, with a fake `docker` that runs the container commands (tar, sh)
on the repository's own data/ and backups/ folders.

Run on Linux: python3 -m unittest discover deploy/tests
"""

import os
import shutil
import subprocess
import tarfile
import tempfile
import unittest
from pathlib import Path

DEPLOY = Path(__file__).resolve().parent.parent

# "docker compose run ... --entrypoint X backend ARGS" runs X ARGS here, with
# the container's paths replaced by the repository's. Everything is logged.
FAKE_DOCKER = r"""#!/usr/bin/env bash
echo "$*" >> "$FAKE_LOG"
[[ "$1 $2" == "compose run" ]] || exit 0
while [[ "$1" != "--entrypoint" ]]; do shift; done
entrypoint="$2"; shift 3
[[ -z "${FAKE_RUN_FAILS:-}" ]] || exit 1
args=()
for a in "$@"; do
  a="${a//\/app\/data/$FAKE_REPO/data}"
  args+=("${a//\/backups/$FAKE_REPO/backups}")
done
exec "$entrypoint" "${args[@]}"
"""


class BackupRollbackTest(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp)
        bin_dir = self.tmp / "bin"
        bin_dir.mkdir()
        (bin_dir / "docker").write_text(FAKE_DOCKER)
        (bin_dir / "docker").chmod(0o755)
        self.repo = self.tmp / "server"
        self.log = self.tmp / "docker.log"
        self.env = {
            "PATH": f"{bin_dir}:{os.environ['PATH']}",
            "HOME": str(self.tmp),
            "GIT_CONFIG_NOSYSTEM": "1",
            "GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@example.invalid",
            "GIT_COMMITTER_NAME": "t", "GIT_COMMITTER_EMAIL": "t@example.invalid",
            "CHRUPIPE_SKIP_CHECKS": "1",
            "FAKE_LOG": str(self.log),
            "FAKE_REPO": str(self.repo),
        }

        # work -> origin.git -> server, as on the real machine, but the remote
        # isn't on GitHub: there are no checks to ask for.
        work = self.work = self.tmp / "work"
        (work / "deploy").mkdir(parents=True)
        for name in ("chrupipe-autoupdate.sh", "chrupipe-rollback.sh"):
            shutil.copy(DEPLOY / name, work / "deploy" / name)
        (work / ".gitignore").write_text("data/\nbackups/\n")
        self.git(work, "init", "-q", "-b", "main")
        self.old = self.commit("old")
        self.git(self.tmp, "clone", "-q", "--bare", str(work), "origin.git")
        self.git(work, "remote", "add", "origin", str(self.tmp / "origin.git"))
        self.git(self.tmp, "clone", "-q", "origin.git", "server")
        (self.repo / ".git/chrupipe-deployed-commit").write_text(self.old + "\n")

        self.write("newpipe.db", "before")
        self.write("subtitle-cache/1.vtt", "subtitles")
        self.write("archive-hls/secret.key", "key")
        self.write("archive-hls/abc/moov.bin", "video")
        self.write("other/archive-hls/keep.txt", "not the cache")
        self.write("podcast-directory/directory.db", "show list")
        self.write("other/podcast-directory/keep.txt", "not the list")

    def git(self, cwd, *args):
        return subprocess.run(["git", *args], cwd=cwd, env=self.env, check=True,
                              capture_output=True, text=True).stdout.strip()

    def commit(self, text):
        (self.work / "version").write_text(text)
        self.git(self.work, "add", "-A")
        self.git(self.work, "commit", "-q", "-m", text)
        return self.git(self.work, "rev-parse", "HEAD")

    def write(self, name, text):
        path = self.repo / "data" / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)

    def data(self):
        root = self.repo / "data"
        return {str(p.relative_to(root)): p.read_text() for p in root.rglob("*") if p.is_file()}

    def script(self, name, *args, **env):
        return subprocess.run(["bash", str(self.repo / "deploy" / name), *args],
                              env={**self.env, **env}, capture_output=True, text=True)

    def update(self, **env):
        new = self.commit("new")
        self.git(self.work, "push", "-q", "origin", "main")
        return new, self.script("chrupipe-autoupdate.sh", **env)

    def deployed(self):
        return (self.repo / ".git/chrupipe-deployed-commit").read_text().strip()

    def backup(self):
        (path,) = (self.repo / "backups").glob("data-*.tar.gz")
        return path

    def test_backup_holds_everything_but_the_archive_cache(self):
        self.write("newpipe.db-wal", "log")
        before = self.data()
        new, result = self.update()
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertEqual(self.deployed(), new)
        with tarfile.open(self.backup()) as tar:
            files = {m.name for m in tar.getmembers() if m.isfile()}
        self.assertEqual(files, {
            "./newpipe.db", "./newpipe.db-wal", "./subtitle-cache/1.vtt", "./other/archive-hls/keep.txt",
            "./other/podcast-directory/keep.txt",
        })
        self.assertEqual(self.data(), before)
        calls = [c.split()[1] for c in self.log.read_text().splitlines() if c.startswith("compose ")]
        self.assertEqual(calls, ["version", "build", "stop", "run", "up"])

    def test_rollback_restores_the_data_and_keeps_the_cache(self):
        self.update()
        self.write("newpipe.db", "after")
        self.write("newpipe.db-wal", "stale log")
        self.write("newpipe.db-shm", "stale index")
        self.write("newpipe.db-journal", "stale journal")
        self.write("added-later/file", "x")
        self.write(".hidden", "x")
        self.write("archive-hls/new/seg-1.ts", "cached after the update")
        self.write("podcast-directory/directory.db", "newer list")
        result = self.script("chrupipe-rollback.sh", "--yes")
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertEqual(self.data(), {
            "newpipe.db": "before",
            "subtitle-cache/1.vtt": "subtitles",
            "other/archive-hls/keep.txt": "not the cache",
            "other/podcast-directory/keep.txt": "not the list",
            "podcast-directory/directory.db": "newer list",
            "archive-hls/secret.key": "key",
            "archive-hls/abc/moov.bin": "video",
            "archive-hls/new/seg-1.ts": "cached after the update",
        })
        self.assertEqual(self.git(self.repo, "rev-parse", "HEAD"), self.old)
        self.assertEqual(self.deployed(), self.old)

    def test_rollback_to_an_older_backup_that_includes_the_cache(self):
        self.update()
        self.write("archive-hls/secret.key", "old key")
        subprocess.run(["tar", "czf", str(self.backup()), "-C", str(self.repo / "data"), "."], check=True)
        self.write("archive-hls/secret.key", "current key")
        self.write("newpipe.db", "after")
        result = self.script("chrupipe-rollback.sh", "--yes")
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertEqual(self.data()["newpipe.db"], "before")
        self.assertEqual(self.data()["archive-hls/secret.key"], "current key")

    def test_rollback_with_keep_data_changes_no_data(self):
        self.update()
        self.write("newpipe.db", "after")
        before = self.data()
        result = self.script("chrupipe-rollback.sh", "--yes", "--keep-data")
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertEqual(self.data(), before)

    def test_failed_backup_keeps_the_old_version(self):
        _, result = self.update(FAKE_RUN_FAILS="1")
        self.assertEqual(result.returncode, 1)
        self.assertEqual(self.deployed(), self.old)
        calls = self.log.read_text()
        self.assertIn("compose start backend", calls)
        self.assertNotIn("compose up", calls)


if __name__ == "__main__":
    unittest.main()
