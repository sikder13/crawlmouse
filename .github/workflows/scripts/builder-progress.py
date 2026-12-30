#!/usr/bin/env python3
"""Public progress output: fixed stage names, counts and durations only."""
import fcntl
import glob
import hashlib
import importlib.util
import json
import os
import re
import signal
import subprocess
import sys
import time

sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("builder_recovery", os.path.join(HERE, "builder-recovery.py"))
recovery = importlib.util.module_from_spec(spec)
spec.loader.exec_module(recovery)

PROGRESS_SECONDS = 180
CHECKPOINT_SECONDS = 300
POLL_SECONDS = 5
STAGES = (
    "starting", "implementing", "installing", "building", "gate", "formatting",
    "lint", "type check", "spec generators", "screen pictures", "unit tests", "pushing",
)


def classify(command):
    if not isinstance(command, str):
        return None
    c = command.strip()
    rules = [
        (r"(?:^|[;&|]\s*)git(?:\s+-C\s+\S+)?\s+push(?:\s|$)", "pushing"),
        (r"(?:^|[\s/])(?:playwright)(?:\s|$)|check-screen-pictures\.mjs", "screen pictures"),
        (r"(?:^|[\s/])prettier(?:\s|$)", "formatting"),
        (r"check-specs\.sh|generate-specs", "spec generators"),
        (r"(?:^|[\s/])(?:vitest|jest)(?:\s|$)|\bpnpm\s+(?:run\s+)?test(?:\s|$)|\bpnpm\s+--filter\s+\S+\s+test(?:\s|$)", "unit tests"),
        (r"(?:^|[\s/])(?:eslint|lint)(?:\s|$)", "lint"),
        (r"(?:^|[\s/])(?:tsc|typecheck)(?:\s|$)", "type check"),
        (r"scripts/prepush\.sh|\bpnpm\s+(?:run\s+)?prepush(?::fast)?(?:\s|$)", "gate"),
        (r"\bpnpm\s+(?:install|i|add)(?:\s|$)", "installing"),
        (r"\b(?:next\s+build|pnpm\s+(?:run\s+)?build|turbo\s+(?:run\s+)?build)\b", "building"),
    ]
    for pattern, stage in rules:
        if re.search(pattern, c):
            return stage
    return None


class Sessions:
    def __init__(self, directory=None):
        config = os.environ.get("CLAUDE_CONFIG_DIR") or os.path.join(os.path.expanduser("~"), ".claude")
        self.directory = directory or os.path.join(config, "projects")
        self.offsets = {}
        self.turns = set()
        self.active = {}
        self.gate_substage = None

    def update(self):
        events = []
        for path in glob.glob(os.path.join(self.directory, "**", "*.jsonl"), recursive=True):
            try:
                fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
                with os.fdopen(fd, "rb") as f:
                    start = self.offsets.get(path, 0)
                    if os.fstat(f.fileno()).st_size < start:
                        start = 0
                    f.seek(start)
                    data = f.read()
            except OSError:
                continue
            end = data.rfind(b"\n")
            if end < 0:
                self.offsets[path] = start
                continue
            self.offsets[path] = start + end + 1
            for line in data[:end].splitlines():
                try:
                    obj = json.loads(line)
                except (ValueError, UnicodeError):
                    continue
                if isinstance(obj, dict):
                    stamp = obj.get("timestamp")
                    events.append((stamp if isinstance(stamp, str) else "", len(events), obj))
        events.sort(key=lambda x: (x[0], x[1]))
        for _, _, obj in events:
            msg = obj.get("message")
            if not isinstance(msg, dict):
                continue
            kind = obj.get("type")
            if kind == "assistant":
                ident = msg.get("id") or obj.get("uuid")
                if isinstance(ident, str):
                    self.turns.add(ident)
            content = msg.get("content")
            if not isinstance(content, list):
                continue
            for block in content:
                if not isinstance(block, dict):
                    continue
                if kind == "assistant" and block.get("type") == "tool_use":
                    ident = block.get("id")
                    if not isinstance(ident, str):
                        continue
                    stage = "implementing"
                    if block.get("name") == "Bash":
                        inp = block.get("input")
                        if isinstance(inp, dict):
                            stage = classify(inp.get("command")) or "implementing"
                    self.active[ident] = stage
                elif kind == "user" and block.get("type") == "tool_result":
                    ident = block.get("tool_use_id")
                    if isinstance(ident, str):
                        self.active.pop(ident, None)


def descendants(root):
    if not root:
        return []
    children = {}
    for name in os.listdir("/proc"):
        if name.isdigit():
            info = recovery.proc_info(int(name))
            if info:
                children.setdefault(info["ppid"], []).append(int(name))
    result = []
    stack = list(children.get(int(root), []))
    seen = set()
    while stack:
        pid = stack.pop()
        if pid in seen:
            continue
        seen.add(pid)
        result.append(pid)
        stack.extend(children.get(pid, []))
    return result


def process_stage(root):
    # Descendant order is not guaranteed depth-first; prefer the deepest process.
    found = []
    for pid in descendants(root):
        try:
            with open(f"/proc/{pid}/cmdline", "rb") as f:
                args = [os.fsdecode(x) for x in f.read().split(b"\0") if x]
        except OSError:
            continue
        if not args:
            continue
        # Avoid classifying a whole shell wrapper by text inside another command.
        exe = os.path.basename(args[0])
        if exe in ("bash", "sh", "dash") and len(args) > 2 and args[1] in ("-c", "-lc"):
            command = args[2]
            # The command runner may wrap the actual command in a quoted shell string.
            stage = classify(command)
        else:
            command = " ".join([exe] + args[1:])
            stage = classify(command)
        if stage:
            depth = 0
            cur = pid
            while cur and cur != root and depth < 50:
                info = recovery.proc_info(cur)
                if not info:
                    break
                cur = info["ppid"]
                depth += 1
            found.append((depth, stage))
    if not found:
        return None
    found.sort(key=lambda x: x[0])
    return found[-1][1]


class Changes:
    def __init__(self, repo, base, now):
        self.repo = repo
        self.base = base
        self.fingerprint = None
        self.count = 0
        self.last = now

    def update(self, now):
        try:
            names = set(recovery.split0(recovery.git(
                self.repo, "diff", "--no-ext-diff", "--no-textconv", "--no-renames",
                "--name-only", "-z", self.base, "--")))
            names.update(recovery.split0(recovery.git(
                self.repo, "ls-files", "--others", "--exclude-standard", "-z")))
            h = hashlib.sha256()
            h.update(recovery.git(self.repo, "rev-parse", "HEAD"))
            for name in sorted(names):
                full = os.path.join(self.repo, name)
                h.update(os.fsencode(name) + b"\0")
                try:
                    st = os.lstat(full)
                    h.update(f"{st.st_mode}:{st.st_size}:{st.st_mtime_ns}".encode())
                except OSError:
                    h.update(b"missing")
            fp = h.hexdigest()
            self.count = len(names)
            if self.fingerprint is not None and fp != self.fingerprint:
                self.last = now
            self.fingerprint = fp
        except Exception:
            pass


def line(elapsed, stage, turns, changed, since):
    safe = stage if stage in STAGES else "implementing"
    values = [max(0, int(x)) for x in (elapsed, turns, changed, since)]
    return (f"Build progress: elapsed={values[0]}s stage={safe} turns={values[1]} "
            f"changed_files={values[2]} since_last_change={values[3]}s")


class Reporter:
    def __init__(self, emit, now):
        self.emit = emit
        self.started = now
        self.last_print = None
        self.last_stage = None

    def update(self, now, stage, turns, changes):
        if (self.last_print is None or stage != self.last_stage
                or now - self.last_print >= PROGRESS_SECONDS):
            self.emit(line(now - self.started, stage, turns, changes.count, now - changes.last))
            self.last_print = now
            self.last_stage = stage


def open_step_log(pid):
    """Find the outer workflow action, whose output is the live step log.
    The command process itself has pipes connected to the private session stream."""
    chain = []
    cur = int(pid)
    for _ in range(50):
        info = recovery.proc_info(cur)
        if not info:
            break
        chain.append((cur, info))
        if cur <= 1:
            break
        cur = info["ppid"]
    # The action process is the closest match to the live step log. The process
    # just below Runner.Worker is only a fallback: on a runner that process is the
    # step shell, so trying it first sends progress to the job log even when the
    # action process is further down the chain.
    candidates = []
    for current, _ in chain:
        try:
            with open(f"/proc/{current}/cmdline", "rb") as f:
                cmd = f.read()
            if b"src/entrypoints/run.ts" in cmd:
                candidates.append(current)
        except OSError:
            pass
    for index, (current, info) in enumerate(chain):
        if info["comm"] == "Runner.Worker" and index > 0:
            candidates.append(chain[index - 1][0])
    for current in candidates:
        try:
            return os.open(f"/proc/{current}/fd/1", os.O_WRONLY | os.O_APPEND)
        except OSError:
            try:
                return os.open(f"/proc/{current}/fd/1", os.O_WRONLY)
            except OSError:
                pass
    return None


def monitor(root, logfd):
    p = recovery.paths()
    os.umask(0o077)

    def terminate(_sig, _frame):
        raise SystemExit(0)

    signal.signal(signal.SIGTERM, terminate)
    signal.signal(signal.SIGINT, terminate)
    history = os.path.join(p["state"], "progress.log")
    live = logfd is not None

    def emit(message):
        nonlocal live
        data = (message + "\n").encode("ascii", "replace")
        if live:
            try:
                os.write(logfd, b"\n" + data)
                return
            except OSError:
                live = False
        with open(history, "ab") as f:
            f.write(data)

    initial = recovery.read_json(p["initial"])
    now = time.monotonic()
    sessions = Sessions()
    changes_ = Changes(initial["repo"], initial["base"], now)
    reporter = Reporter(emit, now)
    root_info = recovery.proc_info(root)
    root_record = {"pid": root, "start": root_info["start"] if root_info else None}
    recovery.atomic_json(os.path.join(p["state"], "log-status.json"), {"live": live})
    next_checkpoint = now + CHECKPOINT_SECONDS
    child = None
    try:
        while not os.path.exists(p["stop"]):
            if not recovery.alive(root_record):
                break
            now = time.monotonic()
            sessions.update()
            changes_.update(now)
            stage = process_stage(root)
            if not stage:
                stage = next(reversed(sessions.active.values()), None) if sessions.active else None
            if not stage:
                stage = "implementing" if sessions.turns else "starting"
            reporter.update(now, stage, len(sessions.turns), changes_)
            if child is not None and child.poll() is not None:
                if child.returncode != 0:
                    emit("Build progress: recovery checkpoint failed.")
                child = None
            if now >= next_checkpoint and child is None:
                next_checkpoint = now + CHECKPOINT_SECONDS
                if os.environ.get("BUILDER_RECOVERY_PUBLIC_KEY", "").strip():
                    child = subprocess.Popen(
                        [sys.executable, "-I", os.path.join(HERE, "builder-recovery.py"), "checkpoint"],
                        stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                        stderr=subprocess.DEVNULL, close_fds=True)
            recovery.atomic_json(os.path.join(p["state"], "log-status.json"), {"live": live})
            time.sleep(POLL_SECONDS)
    finally:
        if child is not None and child.poll() is None:
            child.terminate()
            try:
                child.wait(timeout=3)
            except subprocess.TimeoutExpired:
                child.kill()
        if logfd is not None:
            os.close(logfd)


def start(root):
    p = recovery.paths()
    if not os.path.isfile(p["initial"]):
        return
    with open(os.path.join(p["state"], "start.lock"), "a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        if os.path.exists(p["stop"]):
            return
        if os.path.isfile(p["pid"]) and recovery.alive(recovery.read_json(p["pid"])):
            return
        # The action may have switched to an existing pull request branch before
        # launching the command. Use that checkout as the recovery base.
        marker = os.path.join(p["state"], "started")
        if not os.path.exists(marker):
            recovery.record_initial(refresh=True)
            with open(marker, "w"):
                pass
        logfd = open_step_log(root)
        # Double fork so the monitor is independent of the command process.
        pid = os.fork()
        if pid == 0:
            try:
                os.setsid()
                info = recovery.proc_info(os.getpid())
                recovery.atomic_json(p["pid"], {"pid": os.getpid(), "start": info["start"]})
                devnull = os.open(os.devnull, os.O_RDWR)
                for fd in (0, 1, 2):
                    os.dup2(devnull, fd)
                if devnull > 2:
                    os.close(devnull)
                lock.close()
                monitor(root, logfd)
            except BaseException:
                pass
            finally:
                os._exit(0)
        # Wait until the detached process has recorded itself.
        for _ in range(100):
            if os.path.isfile(p["pid"]):
                try:
                    if recovery.read_json(p["pid"]).get("pid") == pid:
                        break
                except Exception:
                    pass
            time.sleep(0.01)
        if logfd is not None:
            os.close(logfd)


def hook_output(event):
    if not isinstance(event, dict) or event.get("tool_name") != "Bash":
        return None
    inp = event.get("tool_input")
    if not isinstance(inp, dict):
        return None
    if inp.get("command") not in ("pnpm prepush", "pnpm prepush:fast"):
        return None
    updated = dict(inp)
    updated["timeout"] = 7200000
    return {"hookSpecificOutput": {
        "hookEventName": "PreToolUse",
        "updatedInput": updated,
    }}


def replay():
    p = recovery.paths()
    path = os.path.join(p["state"], "progress.log")
    if not os.path.isfile(path):
        return
    pattern = re.compile(
        r"Build progress: (?:elapsed=\d+s stage=(?:" + "|".join(map(re.escape, STAGES)) +
        r") turns=\d+ changed_files=\d+ since_last_change=\d+s|recovery checkpoint failed\.)")
    with open(path, encoding="utf-8", errors="replace") as f:
        for value in f:
            value = value.rstrip("\n")
            if pattern.fullmatch(value):
                print(value)


def main():
    command = sys.argv[1] if len(sys.argv) > 1 else ""
    if command == "hook":
        try:
            result = hook_output(json.load(sys.stdin))
            if result:
                print(json.dumps(result))
        except Exception:
            pass
        return 0
    if command == "start":
        try:
            start(int(sys.argv[2]))
        except Exception:
            pass
        return 0
    if command == "replay":
        replay()
        return 0
    return 2


if __name__ == "__main__":
    sys.exit(main())
