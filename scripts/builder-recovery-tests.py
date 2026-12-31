#!/usr/bin/env python3
"""Integration checks for build progress and encrypted recovery."""
import hashlib
import importlib.util
import io
import json
import os
import shutil
import subprocess
import sys
import tarfile
import tempfile
import time
import unittest
import urllib.request
from pathlib import Path
from unittest import mock

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / ".github" / "workflows" / "scripts"


def load(name, filename):
    spec = importlib.util.spec_from_file_location(name, filename)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


recovery = load("test_recovery", SOURCE / "builder-recovery.py")
progress = load("test_progress", SOURCE / "builder-progress.py")

TOOLS = Path(os.environ.get("BUILDER_TEST_TOOLS", "/nonexistent"))


def obtain_tools():
    """Use local test tools, or install the same checksum-verified releases as the workflow."""
    if TOOLS.is_dir() and (TOOLS / "age").exists():
        return TOOLS
    cache = Path(tempfile.gettempdir()) / "crawlmouse-builder-test-tools"
    cache.mkdir(mode=0o700, exist_ok=True)
    specs = [
        ("age", "https://github.com/FiloSottile/age/releases/download/v1.4.0/age-v1.4.0-linux-amd64.tar.gz",
         "63d2f666efd5456eff86c956449ecb322f2b6eb6c5a5af4714ebb318650867cd", ["age/age", "age/age-keygen"]),
        ("gitleaks", "https://github.com/gitleaks/gitleaks/releases/download/v8.30.1/gitleaks_8.30.1_linux_x64.tar.gz",
         "551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb", ["gitleaks"]),
    ]
    for tool, url, digest, members in specs:
        if all((cache / Path(m).name).is_file() for m in members):
            continue
        with urllib.request.urlopen(url, timeout=45) as response:
            data = response.read()
        if hashlib.sha256(data).hexdigest() != digest:
            raise RuntimeError("test tool checksum mismatch")
        with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as archive:
            for member in members:
                dest = cache / Path(member).name
                dest.write_bytes(archive.extractfile(member).read())
                dest.chmod(0o700)
    return cache


class RecoveryTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tools = obtain_tools()

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="builder-test-"))
        self.repo = self.tmp / "repo"
        self.temp = self.tmp / "runner"
        self.home = self.tmp / "home"
        for d in (self.repo, self.temp / "builder-helpers", self.home):
            d.mkdir(parents=True)
        for name in ("builder-recovery.py", "builder-progress.py"):
            shutil.copy(SOURCE / name, self.temp / "builder-helpers" / name)
        for name in ("age", "gitleaks"):
            shutil.copy(self.tools / name, self.temp / "builder-helpers" / name)
        self.identity = self.tmp / "identity"
        subprocess.run([str(self.tools / "age-keygen"), "-o", str(self.identity)],
                       check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        public = subprocess.check_output(
            [str(self.tools / "age-keygen"), "-y", str(self.identity)], text=True).strip()
        self.secret = "private-test-value-" + "Q7x9Lm2P8v4N6z3R"
        env = {
            "PATH": os.environ.get("PATH", "/usr/bin:/bin"),
            "HOME": str(self.home),
            "RUNNER_TEMP": str(self.temp),
            "GITHUB_WORKSPACE": str(self.repo),
            "GITHUB_OUTPUT": str(self.temp / "output"),
            "GIT_CONFIG_NOSYSTEM": "1",
            "GIT_CONFIG_GLOBAL": "/dev/null",
            "GIT_AUTHOR_NAME": "Udaay Sikder",
            "GIT_AUTHOR_EMAIL": "test@example.invalid",
            "GIT_COMMITTER_NAME": "Udaay Sikder",
            "GIT_COMMITTER_EMAIL": "test@example.invalid",
            "BUILDER_RECOVERY_PUBLIC_KEY": public,
            "RECOVERY_GITHUB_TOKEN": self.secret,
        }
        self.patch = mock.patch.dict(os.environ, env, clear=True)
        self.patch.start()
        self.git("init", "-q", "-b", "main")
        self.put("committed.txt", "base\n")
        self.put("staged.txt", "base\n")
        self.put("unstaged.txt", "base\n")
        self.put("delete.txt", "delete me\n")
        self.put(".gitignore", "ignored.txt\n")
        self.put("picture.png", b"\x89PNG\r\n\x1a\n\x00old")
        self.git("add", ".")
        self.git("commit", "-qm", "initial")
        self.base = self.git("rev-parse", "HEAD").strip()
        recovery.record_initial()
        self.artifact = Path(recovery.paths()["artifact"])

    def tearDown(self):
        try:
            if os.path.exists(recovery.paths()["state"]):
                recovery.stop_monitor()
        finally:
            self.patch.stop()
            shutil.rmtree(self.tmp, ignore_errors=True)

    def git(self, *args, cwd=None):
        return subprocess.check_output(["git", *args], cwd=cwd or self.repo,
                                       stderr=subprocess.PIPE).decode()

    def put(self, name, data):
        p = self.repo / name
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(data if isinstance(data, bytes) else data.encode())

    def decrypt(self):
        raw = subprocess.check_output(
            [str(self.tools / "age"), "-d", "-i", str(self.identity), str(self.artifact)])
        with tarfile.open(fileobj=io.BytesIO(raw)) as tar:
            patch = tar.extractfile("recovery.patch").read()
            meta = json.loads(tar.extractfile("metadata.json").read())
        return patch, meta

    def test_round_trip_preserves_index_and_excludes_private_files(self):
        self.put("committed.txt", "committed change\n")
        self.git("add", "committed.txt")
        self.git("commit", "-qm", "local commit")
        self.put("staged.txt", "staged change\n")
        self.git("add", "staged.txt")
        self.put("unstaged.txt", "unstaged change\n")
        (self.repo / "delete.txt").unlink()
        picture = b"\x89PNG\r\n\x1a\n\x00\xffnew picture"
        self.put("picture.png", picture)
        self.put("new picture.png", picture + b"2")
        self.put("untracked file.txt", "new file\n")
        self.put("ignored.txt", "ignored content\n")
        self.put(".env", "private environment\n")
        self.put("nested/.env.local", "private environment\n")
        self.put("credentials.json", "{}\n")
        self.put("known.txt", self.secret + "\n")
        fake_token = "ghp_" + "aB3dE5fG7hJ9kL2mN4pQ6rS8tU1vW3xY5zA7c"
        self.put("pattern.txt", "token = " + fake_token + "\n")
        outside = self.tmp / "outside.txt"
        outside.write_text("outside private content\n")
        os.symlink(outside, self.repo / "outside-link")
        os.symlink("committed.txt", self.repo / "inside-link")

        # The repository's real index must remain byte-for-byte unchanged.
        index_path = self.repo / ".git" / "index"
        before = index_path.read_bytes()
        head = self.git("rev-parse", "HEAD")
        self.assertTrue(recovery.checkpoint())
        self.assertEqual(index_path.read_bytes(), before)
        self.assertEqual(self.git("rev-parse", "HEAD"), head)
        encrypted = self.artifact.read_bytes()
        self.assertTrue(encrypted.startswith(b"age-encryption.org/v1\n"))
        self.assertNotIn(b"committed change", encrypted)

        patch, meta = self.decrypt()
        self.assertEqual(meta["base_commit"], self.base)
        self.assertEqual(meta["deleted_files"], ["delete.txt"])
        self.assertFalse(meta["merge_unfinished"])
        for forbidden in (self.secret.encode(), fake_token.encode(), b"outside private content",
                          b"ignored content", b"private environment"):
            self.assertNotIn(forbidden, patch)

        restored = self.tmp / "restored"
        subprocess.run(["git", "clone", "-q", str(self.repo), str(restored)], check=True)
        self.git("reset", "-q", "--hard", self.base, cwd=restored)
        subprocess.run(["git", "apply", "--binary", "-"], input=patch, cwd=restored, check=True)
        for name in ("committed.txt", "staged.txt", "unstaged.txt", "picture.png",
                     "new picture.png", "untracked file.txt"):
            self.assertEqual((restored / name).read_bytes(), (self.repo / name).read_bytes(), name)
        self.assertFalse((restored / "delete.txt").exists())
        self.assertEqual(os.readlink(restored / "inside-link"), "committed.txt")
        for name in ("ignored.txt", ".env", "credentials.json", "known.txt", "pattern.txt",
                     "outside-link"):
            self.assertFalse(os.path.lexists(restored / name), name)
        self.assertEqual(list((self.temp / "builder-state").glob("snapshot-*")), [])

    def test_no_changes_and_fail_closed(self):
        self.assertFalse(recovery.checkpoint())
        self.assertFalse(self.artifact.exists())
        self.put("new.txt", "new\n")

        with mock.patch.dict(os.environ, {"BUILDER_RECOVERY_PUBLIC_KEY": ""}):
            with self.assertRaises(RuntimeError):
                recovery.checkpoint()
        self.assertFalse(self.artifact.exists())

        scanner = self.temp / "builder-helpers" / "gitleaks"
        scanner.rename(scanner.with_suffix(".saved"))
        with self.assertRaises(RuntimeError):
            recovery.checkpoint()
        self.assertFalse(self.artifact.exists())

        scanner.write_text("#!/bin/sh\nexit 2\n")
        scanner.chmod(0o700)
        with self.assertRaises(RuntimeError):
            recovery.checkpoint()
        self.assertFalse(self.artifact.exists())
        scanner.unlink()
        scanner.with_suffix(".saved").rename(scanner)

        age = self.temp / "builder-helpers" / "age"
        age.write_text("#!/bin/sh\nexit 2\n")
        age.chmod(0o700)
        with mock.patch("sys.stdout", new_callable=io.StringIO):
            recovery.finalize()
        self.assertFalse(self.artifact.exists())
        self.assertIn("saved=false", (self.temp / "output").read_text())

    def test_secret_in_deleted_content_is_excluded(self):
        self.put("unstaged.txt", self.secret + "\n")
        self.git("add", "unstaged.txt")
        self.git("commit", "-qm", "secret base")
        secret_base = self.git("rev-parse", "HEAD").strip()
        recovery.atomic_json(recovery.paths()["initial"], {
            "repo": str(self.repo.resolve()), "base": secret_base, "branch": "main"})
        (self.repo / "unstaged.txt").unlink()
        self.put("safe.txt", "safe\n")
        self.assertTrue(recovery.checkpoint())
        patch, meta = self.decrypt()
        self.assertNotIn(self.secret.encode(), patch)
        self.assertIn(b"safe.txt", patch)
        self.assertEqual(meta["excluded_file_count"], 1)

    def test_pushed_work_and_finalization(self):
        remote = self.tmp / "remote.git"
        subprocess.run(["git", "init", "-q", "--bare", str(remote)], check=True)
        self.git("remote", "add", "origin", str(remote))
        self.git("push", "-q", "-u", "origin", "main")
        self.put("committed.txt", "pushed change\n")
        self.git("add", "committed.txt")
        self.git("commit", "-qm", "change")
        self.assertTrue(recovery.checkpoint())
        self.git("push", "-q", "origin", "main")
        with mock.patch("sys.stdout", new_callable=io.StringIO):
            recovery.finalize()
        self.assertFalse(self.artifact.exists())
        self.put("later.txt", "later\n")
        self.assertTrue(recovery.checkpoint())
        _, meta = self.decrypt()
        self.assertEqual(meta["base_commit"], self.git("rev-parse", "HEAD").strip())

    def test_unfinished_merge_metadata(self):
        (self.repo / ".git" / "MERGE_HEAD").write_text(self.base + "\n")
        self.put("new.txt", "merge work\n")
        self.assertTrue(recovery.checkpoint())
        _, meta = self.decrypt()
        self.assertTrue(meta["merge_unfinished"])
        self.assertEqual(meta["merge_heads"], [self.base])

    def session(self, records):
        directory = self.home / ".claude" / "projects" / "test"
        directory.mkdir(parents=True, exist_ok=True)
        path = directory / "session.jsonl"
        with open(path, "a") as f:
            for record in records:
                f.write(json.dumps(record) + "\n")
        return path

    def call(self, number, command):
        return {"type": "assistant", "timestamp": f"2026-01-01T00:00:{number:02d}Z",
                "message": {"id": f"m{number}", "content": [
                    {"type": "tool_use", "id": f"t{number}", "name": "Bash",
                     "input": {"command": command}}]}}

    def done(self, number):
        return {"type": "user", "timestamp": f"2026-01-01T00:00:{number:02d}Z",
                "message": {"content": [{"type": "tool_result", "tool_use_id": f"t{number}",
                                         "content": self.secret}]}}

    def test_progress_is_incremental_and_public_safe(self):
        malicious = "::error::\n##[set-output name=x] " + self.secret
        path = self.session([self.call(1, "pnpm prepush:fast")])
        sessions = progress.Sessions()
        changes = progress.Changes(str(self.repo), self.base, 0)
        output = []
        reporter = progress.Reporter(output.append, 0)

        def tick(now):
            sessions.update()
            changes.update(now)
            stage = next(reversed(sessions.active.values()), "implementing")
            reporter.update(now, stage, len(sessions.turns), changes)

        tick(0)
        self.assertIn("stage=gate turns=1 changed_files=0", output[-1])
        with open(path, "a") as f:
            f.write(json.dumps(self.done(2)))
        tick(5)
        self.assertEqual(len(output), 1)
        with open(path, "a") as f:
            f.write("\n")
        self.put("changed-" + "name.txt", malicious)
        self.session([self.call(3, "pnpm lint # " + malicious)])
        tick(10)
        self.assertIn("stage=lint turns=2 changed_files=1", output[-1])
        self.session([self.done(4), self.call(5, malicious)])
        tick(15)
        self.assertIn("stage=implementing turns=3", output[-1])
        tick(194)
        self.assertEqual(len(output), 3)
        tick(195)
        self.assertEqual(len(output), 4)
        self.assertIn("since_last_change=185s", output[-1])
        joined = "\n".join(output)
        self.assertNotIn(self.secret, joined)
        self.assertNotIn("::", joined)
        self.assertNotIn("##[", joined)
        self.assertNotIn("changed-name", joined)
        self.assertIn("stage=implementing", progress.line(1, malicious, 1, 1, 1))

        # CI and replay accept only the same constrained lines.
        (self.temp / "builder-state" / "progress.log").write_text(joined + "\n" + malicious + "\n")
        with mock.patch("sys.stdout", new_callable=io.StringIO) as captured:
            progress.replay()
        self.assertEqual(captured.getvalue(), joined + "\n")

    def test_live_monitor_uses_outer_step_output(self):
        # Simulate the outer action launching a command with private stdout and stderr.
        child = (
            "import importlib.util,os,sys,time,subprocess\n"
            "spec=importlib.util.spec_from_file_location('p',sys.argv[1])\n"
            "p=importlib.util.module_from_spec(spec);spec.loader.exec_module(p)\n"
            "p.start(os.getpid())\n"
            "print('private protocol',flush=True)\n"
            "time.sleep(2)\n"
        )
        outer = (
            "import subprocess,sys\n"
            "r=subprocess.run([sys.executable,'-c',sys.argv[2],sys.argv[3]],"
            "capture_output=True,text=True)\n"
            "sys.exit(0 if r.stdout.strip()=='private protocol' and not r.stderr else 3)\n"
        )
        result = subprocess.run(
            [sys.executable, "-c", outer, "src/entrypoints/run.ts", child,
             str(self.temp / "builder-helpers" / "builder-progress.py")],
            capture_output=True, text=True, timeout=20)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("Build progress:", result.stdout)
        self.assertNotIn("private protocol", result.stdout)
        recovery.stop_monitor()

    def test_gate_timeout_hook_only_changes_exact_commands(self):
        for command in ("pnpm prepush", "pnpm prepush:fast"):
            inp = {"command": command, "description": "Run checks", "timeout": 1000}
            result = progress.hook_output({"tool_name": "Bash", "tool_input": inp})
            specific = result["hookSpecificOutput"]
            self.assertEqual(specific["updatedInput"], {**inp, "timeout": 7200000})
            self.assertNotIn("permissionDecision", specific)
        for command in ("pnpm lint", "pnpm prepush && echo x", "pnpm prepush:other",
                        "bash scripts/prepush.sh"):
            self.assertIsNone(progress.hook_output(
                {"tool_name": "Bash", "tool_input": {"command": command}}))


if __name__ == "__main__":
    unittest.main(verbosity=2)
