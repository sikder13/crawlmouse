#!/usr/bin/env python3
"""Create scanned, encrypted checkpoints of unpushed build work."""
import base64
import fcntl
import fnmatch
import glob
import hashlib
import io
import json
import os
import re
import shutil
import signal
import stat
import subprocess
import sys
import tarfile
import tempfile
import time
import urllib.parse
from contextlib import contextmanager


def paths():
    temp = os.environ["RUNNER_TEMP"]
    state = os.path.join(temp, "builder-state")
    return {
        "temp": temp,
        "state": state,
        "helpers": os.path.join(temp, "builder-helpers"),
        "initial": os.path.join(state, "initial.json"),
        "pid": os.path.join(state, "monitor.json"),
        "stop": os.path.join(state, "stop"),
        "out": os.path.join(temp, "builder-recovery"),
        "artifact": os.path.join(temp, "builder-recovery", "recovery.tar.age"),
    }


def private_dir(path):
    os.makedirs(path, mode=0o700, exist_ok=True)
    if not stat.S_ISDIR(os.lstat(path).st_mode):
        raise RuntimeError("unsafe directory")


def atomic_json(path, value):
    fd, tmp = tempfile.mkstemp(dir=os.path.dirname(path), prefix=".json-")
    try:
        with os.fdopen(fd, "w") as f:
            json.dump(value, f)
        os.replace(tmp, path)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)


def read_json(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


@contextmanager
def locked():
    p = paths()
    private_dir(p["state"])
    with open(os.path.join(p["state"], "recovery.lock"), "a") as f:
        fcntl.flock(f, fcntl.LOCK_EX)
        try:
            yield
        finally:
            fcntl.flock(f, fcntl.LOCK_UN)


def git_env(extra=None):
    env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_") or k in (
        "GIT_CONFIG_GLOBAL", "GIT_CONFIG_SYSTEM", "GIT_CONFIG_NOSYSTEM",
        "GIT_CONFIG_COUNT") or k.startswith(("GIT_CONFIG_KEY_", "GIT_CONFIG_VALUE_"))}
    env.update({"GIT_OPTIONAL_LOCKS": "0", "GIT_TERMINAL_PROMPT": "0", "LC_ALL": "C"})
    if extra:
        env.update(extra)
    return env


def git(repo, *args, data=None, env=None, check=True, timeout=30):
    cmd = [
        "git", "--no-pager",
        "-c", "core.hooksPath=/dev/null",
        "-c", "core.fsmonitor=false",
        "-c", "core.quotePath=false",
        "-c", "diff.external=",
        "-C", repo, *args,
    ]
    r = subprocess.run(cmd, input=data, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                       env=env if env is not None else git_env(), timeout=timeout)
    if check and r.returncode != 0:
        raise RuntimeError("git command failed")
    return r.stdout if check else r


def text(b):
    return os.fsdecode(b).strip()


def split0(b):
    return [os.fsdecode(x) for x in b.split(b"\0") if x]


def branch(repo):
    r = git(repo, "symbolic-ref", "--quiet", "--short", "HEAD", check=False)
    return text(r.stdout) if r.returncode == 0 else ""


def record_initial(refresh=False):
    p = paths()
    private_dir(p["state"])
    if os.path.exists(p["initial"]) and not refresh:
        return read_json(p["initial"])
    repo = os.path.realpath(os.environ["GITHUB_WORKSPACE"])
    top = text(git(repo, "rev-parse", "--show-toplevel"))
    if os.path.realpath(top) != repo:
        raise RuntimeError("checkout unavailable")
    initial = {
        "repo": repo,
        "base": text(git(repo, "rev-parse", "--verify", "HEAD")),
        "branch": branch(repo),
    }
    atomic_json(p["initial"], initial)
    return initial


def excluded(name):
    parts = name.replace("\\", "/").split("/")
    low = [x.lower() for x in parts]
    base = low[-1]
    if any(x in (".git", ".ssh", ".aws", ".gnupg") for x in low):
        return True
    if any(x.startswith(".env") for x in low):
        return True
    if len(low) >= 2 and low[0] == ".claude" and low[1] == "projects":
        return True
    patterns = [
        "*.pem", "*.key", "*.p12", "*.pfx", "*.jks", "*.keystore",
        "id_rsa*", "id_dsa*", "id_ecdsa*", "id_ed25519*",
        ".npmrc", ".pypirc", ".netrc", "_netrc", ".git-credentials",
        "git-credentials*", "credentials", "credentials.*", "*credentials*.json",
        "secrets.json", "secrets.yaml", "secrets.yml", "secret.json",
        "*service-account*.json", "*.age", "*.key.json",
    ]
    if any(fnmatch.fnmatch(base, pat) for pat in patterns):
        return True
    if name.startswith("/") or ".." in parts:
        return True
    return False


SENSITIVE = re.compile(r"TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|PRIVATE|OAUTH|API_KEY|AUTH", re.I)


def secret_values(repo):
    values = set()

    def add(v):
        if v and len(v) >= 8:
            values.add(v)

    for k, v in os.environ.items():
        if SENSITIVE.search(k):
            add(v)
    # Checkout keeps persisted credentials in separate git config files.
    git_dir = text(git(repo, "rev-parse", "--absolute-git-dir"))
    candidates = [os.path.join(git_dir, "config")]
    candidates += glob.glob(os.path.join(paths()["temp"], "git-credentials-*"))
    for path in candidates:
        try:
            if os.path.isfile(path):
                with open(path, "r", encoding="utf-8", errors="replace") as f:
                    content = f.read()
                for line in content.splitlines():
                    if re.search(r"authorization|password|extraheader", line, re.I):
                        rhs = line.split("=", 1)[-1].strip()
                        add(rhs)
                        for part in rhs.split():
                            if len(part) >= 16:
                                add(part)
                                if len(part) % 4 == 0:
                                    try:
                                        decoded = base64.b64decode(part, validate=True).decode()
                                        if ":" in decoded:
                                            add(decoded.split(":", 1)[1])
                                    except Exception:
                                        pass
        except OSError:
            raise RuntimeError("credential check failed")
    variants = set()
    for v in values:
        raw = v.encode()
        variants.update([
            raw,
            urllib.parse.quote(v, safe="").encode(),
            json.dumps(v)[1:-1].encode(),
            base64.b64encode(raw),
            base64.urlsafe_b64encode(raw),
            base64.b64encode(("x-access-token:" + v).encode()),
        ])
    return variants


def proc_info(pid):
    try:
        with open(f"/proc/{int(pid)}/stat", "r") as f:
            s = f.read()
        rest = s[s.rfind(")") + 2:].split()
        return {"state": rest[0], "ppid": int(rest[1]), "start": rest[19],
                "comm": s[s.find("(") + 1:s.rfind(")")]}
    except (OSError, ValueError, IndexError):
        return None


def remote_heads(repo):
    """Return remote commits without changing any branch or reference."""
    heads = set()
    try:
        r = git(repo, "ls-remote", "--heads", "origin", check=False, timeout=20)
        if r.returncode == 0:
            for line in r.stdout.splitlines():
                sha = line.split(b"\t", 1)[0]
                if re.fullmatch(rb"[0-9a-f]{40,64}", sha):
                    heads.add(sha.decode())
            return heads
    except (subprocess.SubprocessError, RuntimeError):
        pass
    refs = git(repo, "for-each-ref", "--format=%(objectname)", "refs/remotes/origin/")
    return set(text(x) for x in refs.splitlines() if x)


def is_ancestor(repo, a, b):
    if a == b:
        return True
    return git(repo, "merge-base", "--is-ancestor", a, b, check=False).returncode == 0


def tree(repo, commit):
    result = {}
    for entry in git(repo, "ls-tree", "-r", "-z", "--full-tree", commit).split(b"\0"):
        if not entry:
            continue
        meta, name = entry.split(b"\t", 1)
        mode, kind, oid = meta.decode().split()
        result[os.fsdecode(name)] = (mode, oid)
    return result


def read_work(repo, name):
    """Read a worktree entry without following symlinks."""
    parts = name.split("/")
    cur = repo
    for part in parts[:-1]:
        cur = os.path.join(cur, part)
        try:
            st = os.lstat(cur)
        except FileNotFoundError:
            return None
        if not stat.S_ISDIR(st.st_mode):
            return None
    full = os.path.join(repo, name)
    try:
        st = os.lstat(full)
    except FileNotFoundError:
        return None
    if stat.S_ISLNK(st.st_mode):
        target = os.readlink(full)
        resolved = os.path.normpath(os.path.join(os.path.dirname(full), target))
        real = os.path.realpath(full)
        inside = lambda x: x == repo or x.startswith(repo + os.sep)
        if os.path.isabs(target) or not inside(resolved) or not inside(real):
            return ("excluded", b"")
        rel = os.path.relpath(resolved, repo)
        if excluded(rel):
            return ("excluded", b"")
        return ("120000", os.fsencode(target))
    if stat.S_ISREG(st.st_mode):
        fd = os.open(full, os.O_RDONLY | os.O_NOFOLLOW)
        with os.fdopen(fd, "rb") as f:
            data = f.read()
        return ("100755" if st.st_mode & 0o111 else "100644", data)
    if stat.S_ISDIR(st.st_mode):
        return None
    return ("excluded", b"")


def blob_hash(data, algorithm):
    h = hashlib.new(algorithm)
    h.update(b"blob " + str(len(data)).encode() + b"\0" + data)
    return h.hexdigest()


def changes(repo, base):
    old = tree(repo, base)
    algorithm = text(git(repo, "rev-parse", "--show-object-format"))
    names = set()
    names.update(split0(git(repo, "diff", "--no-ext-diff", "--no-textconv", "--no-renames",
                            "--name-only", "-z", base, "--")))
    names.update(split0(git(repo, "ls-files", "--others", "--exclude-standard", "-z")))
    # Also include files added to or removed from the real index since the base.
    # This is read-only.
    names.update(split0(git(repo, "diff", "--cached", "--no-ext-diff", "--no-textconv",
                            "--no-renames", "--name-only", "-z", base, "--")))
    result = {}
    for name in sorted(names):
        prev = old.get(name)
        if excluded(name):
            current = read_work(repo, name) if not name.startswith("/") else None
            if prev is not None or current is not None:
                result[name] = {"excluded": True}
            continue
        if prev and prev[0] == "160000":
            result[name] = {"excluded": True}
            continue
        current = read_work(repo, name)
        if current and current[0] == "excluded":
            result[name] = {"excluded": True}
            continue
        before = git(repo, "cat-file", "blob", prev[1]) if prev else b""
        if current is None:
            if prev is None:
                continue
            result[name] = {"mode": None, "data": b"", "before": before}
        else:
            mode, data = current
            if prev and prev[0] == mode and prev[1] == blob_hash(data, algorithm):
                continue
            result[name] = {"mode": mode, "data": data, "before": before}
    return result


def scan(items, repo, work):
    scanner = os.path.join(paths()["helpers"], "gitleaks")
    if not os.path.isfile(scanner) or not os.access(scanner, os.X_OK):
        raise RuntimeError("scanner unavailable")
    known = secret_values(repo)
    scan_dir = os.path.join(work, "scan")
    os.mkdir(scan_dir)
    mapping = {}
    bad = set()
    for i, (name, item) in enumerate(sorted(items.items())):
        if item.get("excluded"):
            continue
        for j, content in enumerate((item["data"], item["before"])):
            if any(v in content for v in known) or any(v in os.fsencode(name) for v in known):
                bad.add(name)
            if not content:
                continue
            d = os.path.join(scan_dir, f"{i}-{j}")
            os.mkdir(d)
            # Use a neutral name with the original extension so content is scanned as data.
            ext = os.path.splitext(name)[1]
            if not re.fullmatch(r"\.[A-Za-z0-9]{1,10}", ext):
                ext = ".txt"
            fp = os.path.join(d, "content" + ext)
            with open(fp, "wb") as f:
                f.write(content)
            mapping[os.path.realpath(fp)] = name
    config = os.path.join(work, "scanner.toml")
    with open(config, "w") as f:
        f.write("[extend]\nuseDefault = true\n")
    ignore = os.path.join(work, "ignore")
    os.mkdir(ignore)
    report = os.path.join(work, "report.json")
    env = {k: v for k, v in os.environ.items() if k in ("PATH", "LANG", "LC_ALL", "TMPDIR")}
    env["HOME"] = work
    r = subprocess.run([
        scanner, "dir", scan_dir, "--config", config, "--gitleaks-ignore-path", ignore,
        "--ignore-gitleaks-allow", "--redact=100", "--no-banner", "--no-color",
        "--exit-code", "42", "--report-format", "json", "--report-path", report,
        "--log-level", "warn",
    ], cwd=work, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=90)
    logs = (r.stdout + r.stderr).decode("utf-8", "replace")
    if r.returncode not in (0, 42) or re.search(r"\b(ERR|FTL|ERROR)\b", logs):
        raise RuntimeError("scanner failed")
    if not os.path.isfile(report):
        raise RuntimeError("scanner report missing")
    findings = read_json(report)
    if not isinstance(findings, list):
        raise RuntimeError("scanner report invalid")
    if r.returncode == 42 and not findings:
        raise RuntimeError("scanner report inconsistent")
    for finding in findings:
        fp = finding.get("File", "")
        name = mapping.get(os.path.realpath(fp))
        if name is None:
            raise RuntimeError("scanner report unknown file")
        bad.add(name)
    return bad, known


def metadata_state(repo):
    git_dir = text(git(repo, "rev-parse", "--absolute-git-dir"))
    state = {}
    merge = os.path.join(git_dir, "MERGE_HEAD")
    if os.path.isfile(merge):
        with open(merge) as f:
            heads = [x.strip() for x in f if re.fullmatch(r"[0-9a-f]{40,64}", x.strip())]
        state["merge_heads"] = heads
    state["merge_unfinished"] = bool(state.get("merge_heads"))
    state["rebase_unfinished"] = any(os.path.exists(os.path.join(git_dir, x))
                                    for x in ("rebase-merge", "rebase-apply"))
    return state


def remove(path):
    try:
        os.unlink(path)
    except FileNotFoundError:
        pass


def checkpoint():
    p = paths()
    with locked():
        if not os.path.isfile(p["initial"]):
            return False
        initial = read_json(p["initial"])
        repo = initial["repo"]
        base = initial["base"]
        head = text(git(repo, "rev-parse", "--verify", "HEAD"))

        # If the current commit is already on the remote, only later working changes
        # need recovery.
        if head != base:
            heads = remote_heads(repo)
            pushed = head if head in heads else None
            if pushed is None:
                # A later commit on this branch may contain HEAD.
                current_branch = branch(repo)
                if current_branch:
                    ref = git(repo, "rev-parse", "--verify", "--quiet",
                              "refs/remotes/origin/" + current_branch, check=False)
                    if ref.returncode == 0:
                        remote = text(ref.stdout)
                        if remote in heads and is_ancestor(repo, head, remote):
                            pushed = head
            if pushed:
                base = pushed
            else:
                # Keep saved recovery relative to the latest pushed commit on this line,
                # when that commit descends from the initial base.
                common = []
                current_branch = branch(repo)
                if current_branch:
                    ref = git(repo, "rev-parse", "--verify", "--quiet",
                              "refs/remotes/origin/" + current_branch, check=False)
                    if ref.returncode == 0 and text(ref.stdout) in heads:
                        common.append(text(ref.stdout))
                for remote in common:
                    if is_ancestor(repo, base, remote) and is_ancestor(repo, remote, head):
                        base = remote

        items = changes(repo, base)
        state = metadata_state(repo)
        if not items and not state["merge_unfinished"]:
            remove(p["artifact"])
            return False

        key = os.environ.get("BUILDER_RECOVERY_PUBLIC_KEY", "").strip()
        age = os.path.join(p["helpers"], "age")
        if not re.fullmatch(r"age1[0-9a-z]{20,}", key):
            raise RuntimeError("encryption key unavailable")
        if not os.path.isfile(age) or not os.access(age, os.X_OK):
            raise RuntimeError("encryption tool unavailable")

        private_dir(p["out"])
        work = tempfile.mkdtemp(prefix="snapshot-", dir=p["state"])
        try:
            bad, known = scan(items, repo, work)
            kept = {n: i for n, i in items.items() if not i.get("excluded") and n not in bad}
            excluded_count = len(items) - len(kept)
            if not kept and not state["merge_unfinished"]:
                remove(p["artifact"])
                return False

            objects = os.path.join(work, "objects")
            os.mkdir(objects)
            original = text(git(repo, "rev-parse", "--git-path", "objects"))
            if not os.path.isabs(original):
                original = os.path.join(repo, original)
            env = git_env({
                "GIT_INDEX_FILE": os.path.join(work, "index"),
                "GIT_OBJECT_DIRECTORY": objects,
                "GIT_ALTERNATE_OBJECT_DIRECTORIES": os.path.realpath(original),
            })
            git(repo, "read-tree", base, env=env)
            entries = bytearray()
            width = len(base)
            for name, item in sorted(kept.items()):
                if item["mode"] is None:
                    entries += b"0 " + b"0" * width + b"\t" + os.fsencode(name) + b"\0"
                else:
                    oid = text(git(repo, "hash-object", "-w", "--stdin", "--no-filters",
                                   data=item["data"], env=env))
                    entries += (item["mode"] + " " + oid).encode() + b"\t" + os.fsencode(name) + b"\0"
            if entries:
                git(repo, "update-index", "-z", "--index-info", data=bytes(entries), env=env)
            patch = git(repo, "diff", "--cached", "--binary", "--full-index", "--no-renames",
                        "--no-ext-diff", "--no-textconv", "--src-prefix=a/", "--dst-prefix=b/",
                        base, "--", env=env)
            metadata = {
                "version": 1,
                "base_commit": base,
                "initial_commit": initial["base"],
                "head_commit": head,
                "branch": branch(repo),
                "deleted_files": [n for n, i in sorted(kept.items()) if i["mode"] is None],
                "excluded_file_count": excluded_count,
                **state,
            }
            meta = (json.dumps(metadata, indent=2, ensure_ascii=True) + "\n").encode()
            # Re-scan the combined archive contents as well, including metadata.
            for content in (patch, meta):
                if any(v in content for v in known):
                    raise RuntimeError("secret found in recovery data")
            final_items = {"metadata.json": {"data": meta, "before": b""}}
            second = os.path.join(work, "metadata-scan")
            os.mkdir(second)
            meta_bad, _ = scan(final_items, repo, second)
            if meta_bad:
                raise RuntimeError("secret found in recovery metadata")

            archive = io.BytesIO()
            with tarfile.open(fileobj=archive, mode="w") as tar:
                for name, content in (("recovery.patch", patch), ("metadata.json", meta)):
                    info = tarfile.TarInfo(name)
                    info.size = len(content)
                    info.mode = 0o600
                    info.mtime = int(time.time())
                    tar.addfile(info, io.BytesIO(content))
            fd, encrypted = tempfile.mkstemp(prefix=".encrypted-", dir=p["out"])
            try:
                with os.fdopen(fd, "wb") as f:
                    r = subprocess.run([age, "-r", key], input=archive.getvalue(), stdout=f,
                                       stderr=subprocess.PIPE, timeout=60)
                if r.returncode != 0:
                    raise RuntimeError("encryption failed")
                with open(encrypted, "rb") as f:
                    if not f.read(22).startswith(b"age-encryption.org/v1\n"):
                        raise RuntimeError("encryption output invalid")
                os.replace(encrypted, p["artifact"])
            finally:
                remove(encrypted)
            return True
        finally:
            shutil.rmtree(work, ignore_errors=True)


def alive(record):
    info = proc_info(record.get("pid", 0))
    return bool(info and info["state"] != "Z" and info["start"] == record.get("start"))


def stop_monitor():
    p = paths()
    if not os.path.isdir(p["state"]):
        return
    with open(p["stop"], "w"):
        pass
    if not os.path.isfile(p["pid"]):
        return
    record = read_json(p["pid"])
    if alive(record):
        try:
            os.killpg(int(record["pid"]), signal.SIGTERM)
        except ProcessLookupError:
            pass
        for _ in range(50):
            if not alive(record):
                break
            time.sleep(0.1)
        if alive(record):
            try:
                os.killpg(int(record["pid"]), signal.SIGKILL)
            except ProcessLookupError:
                pass


def download_tools():
    import urllib.request
    p = paths()
    specs = [
        ("gitleaks", "https://github.com/gitleaks/gitleaks/releases/download/v8.30.1/gitleaks_8.30.1_linux_x64.tar.gz",
         "551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb", "gitleaks"),
        ("age", "https://github.com/FiloSottile/age/releases/download/v1.4.0/age-v1.4.0-linux-amd64.tar.gz",
         "63d2f666efd5456eff86c956449ecb322f2b6eb6c5a5af4714ebb318650867cd", "age/age"),
    ]
    if not os.environ.get("BUILDER_RECOVERY_PUBLIC_KEY", "").strip():
        print("Recovery is disabled: no recovery public key is configured.")
        return
    try:
        for name, url, digest, member in specs:
            with urllib.request.urlopen(url, timeout=45) as response:
                data = response.read(100 * 1024 * 1024)
            if hashlib.sha256(data).hexdigest() != digest:
                raise RuntimeError("checksum mismatch")
            with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as tar:
                info = tar.getmember(member)
                if not info.isfile():
                    raise RuntimeError("invalid tool archive")
                content = tar.extractfile(info).read()
            dest = os.path.join(p["helpers"], name)
            with open(dest, "wb") as f:
                f.write(content)
            os.chmod(dest, 0o700)
    except Exception:
        for name, *_ in specs:
            remove(os.path.join(p["helpers"], name))
        print("Recovery is disabled: recovery tools could not be installed.")


def finalize():
    p = paths()
    saved = False
    try:
        if os.path.isfile(p["initial"]):
            stop_monitor()
            failed = False
            try:
                saved = checkpoint()
            except Exception:
                failed = True
                # An earlier checkpoint was already scanned and encrypted.
                saved = os.path.isfile(p["artifact"]) and not os.path.islink(p["artifact"])
                print("Final recovery snapshot failed; " +
                      ("using the previous encrypted checkpoint." if saved else "nothing will be uploaded."))
            for leftover in glob.glob(os.path.join(p["state"], "snapshot-*")):
                shutil.rmtree(leftover, ignore_errors=True)
            if saved:
                with open(p["artifact"], "rb") as f:
                    if os.path.islink(p["artifact"]) or not f.read(22).startswith(b"age-encryption.org/v1\n"):
                        saved = False
                        remove(p["artifact"])
            if saved:
                print("Encrypted recovery checkpoint is ready.")
            elif not failed:
                print("No unpushed work to save.")
    except Exception:
        saved = False
        print("Recovery could not finish; nothing will be uploaded.")
    output = os.environ.get("GITHUB_OUTPUT")
    if output:
        with open(output, "a") as f:
            f.write("saved=" + ("true" if saved else "false") + "\n")
    return 0


def main():
    os.umask(0o077)
    command = sys.argv[1] if len(sys.argv) > 1 else ""
    if command == "prepare":
        try:
            p = paths()
            private_dir(p["state"])
            remove(p["stop"])
            record_initial()
        except Exception:
            print("Recovery is unavailable: checkout could not be recorded.")
            return 0
        download_tools()
        return 0
    if command == "checkpoint":
        try:
            print("saved" if checkpoint() else "nothing saved")
            return 0
        except Exception:
            print("Recovery checkpoint failed.")
            return 1
    if command == "finalize":
        return finalize()
    return 2


if __name__ == "__main__":
    sys.exit(main())
