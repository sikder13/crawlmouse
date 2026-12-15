#!/usr/bin/env python3
"""Decide whether this event should start a build.

The workflow calls this on the default branch. It writes step outputs and does not
check out a pull request head. A pull request whose head is another repository,
or whose head can no longer be named, does not proceed.
"""

from __future__ import annotations

import json
import os
import re
import subprocess
import sys

# The trigger must open the comment. Build runs comment as the owner, so a trigger anywhere
# else in a comment could start another run.
TRIGGER = re.compile(r"^\s*@builder([\s.,!?;:]|$)")
BUILD_LABELS = {"build", "build-deep"}

COMMENT_ACTIONS = {
    "issue_comment": "created",
    "pull_request_review_comment": "created",
    "pull_request_review": "submitted",
}


def _names(event: dict) -> set[str]:
    found: set[str] = set()
    for key in ("issue", "pull_request"):
        obj = event.get(key) or {}
        if not isinstance(obj, dict):
            continue
        for label in obj.get("labels") or []:
            if isinstance(label, dict) and isinstance(label.get("name"), str):
                found.add(label["name"])
    return found


def _number(event: dict) -> str:
    for key in ("issue", "pull_request"):
        obj = event.get(key) or {}
        if isinstance(obj, dict) and isinstance(obj.get("number"), int) and obj["number"] > 0:
            return str(obj["number"])
    return ""


def _full_name(repo_obj: object) -> str:
    if not isinstance(repo_obj, dict):
        return ""
    name = repo_obj.get("full_name")
    return name if isinstance(name, str) else ""


def _comment(event: dict, event_name: str) -> tuple[str, str]:
    if event_name == "pull_request_review":
        review = event.get("review") or {}
        if not isinstance(review, dict):
            return "", ""
        body = review.get("body") if isinstance(review.get("body"), str) else ""
        association = review.get("author_association")
        return body, association if isinstance(association, str) else ""
    comment = event.get("comment") or {}
    if not isinstance(comment, dict):
        return "", ""
    body = comment.get("body") if isinstance(comment.get("body"), str) else ""
    association = comment.get("author_association")
    return body, association if isinstance(association, str) else ""


def _is_conversation_on_pull_request(event: dict) -> bool:
    issue = event.get("issue") or {}
    if not isinstance(issue, dict):
        return False
    pull = issue.get("pull_request")
    return isinstance(pull, dict) and isinstance(pull.get("url"), str) and bool(pull["url"])


def _head_is_other_repo(pull: dict, repo: str) -> bool:
    """True when the pull request head is not this repository.

    A missing head repository is a deleted fork. Treat that as other, too.
    """
    head = pull.get("head") if isinstance(pull.get("head"), dict) else {}
    if "repo" not in head or head.get("repo") is None:
        return True
    return _full_name(head.get("repo")).casefold() != repo.casefold()


def _model_for(applied: str, names: set[str], from_label: bool) -> tuple[str, str]:
    deep = applied == "build-deep" if from_label else "build-deep" in names
    if deep:
        return "opus", "high"
    return "sonnet", "medium"


def decide(
    event: dict,
    event_name: str,
    repo: str,
    head_lookup,
) -> dict[str, str]:
    """Return proceed, model, effort, number, and label. Values are fixed tokens."""
    number = _number(event)
    result = {
        "proceed": "false",
        "model": "sonnet",
        "effort": "medium",
        "number": number or "0",
        "label": "",
    }
    if not repo or not number:
        return result

    action = event.get("action") if isinstance(event.get("action"), str) else ""
    names = _names(event)

    if event_name == "issues" and action == "labeled":
        label_obj = event.get("label") if isinstance(event.get("label"), dict) else {}
        applied = label_obj.get("name") if isinstance(label_obj.get("name"), str) else ""
        if applied not in BUILD_LABELS:
            return result
        model, effort = _model_for(applied, names, True)
        result.update(
            proceed="true",
            model=model,
            effort=effort,
            label=applied,
        )
        return result

    expected = COMMENT_ACTIONS.get(event_name)
    if expected is None or action != expected:
        return result

    body, association = _comment(event, event_name)
    if association != "OWNER" or TRIGGER.search(body) is None:
        return result

    if event_name in ("pull_request_review_comment", "pull_request_review"):
        pull = event.get("pull_request") if isinstance(event.get("pull_request"), dict) else {}
        if _head_is_other_repo(pull, repo):
            return result
    elif event_name == "issue_comment" and _is_conversation_on_pull_request(event):
        head = head_lookup(number, repo)
        if head is None or head.casefold() != repo.casefold():
            return result

    model, effort = _model_for("", names, False)
    result.update(proceed="true", model=model, effort=effort)
    return result


def lookup_head(number: str, repo: str) -> str | None:
    """Return the head repository full name, "" if it is gone, or None if the lookup failed."""
    proc = subprocess.run(
        ["gh", "pr", "view", number, "--repo", repo, "--json", "headRepository"],
        check=False,
        capture_output=True,
        text=True,
    )
    if proc.returncode != 0:
        print(proc.stderr.strip(), file=sys.stderr)
        return None
    try:
        data = json.loads(proc.stdout or "{}")
    except json.JSONDecodeError:
        return None
    head = data.get("headRepository")
    if not isinstance(head, dict):
        return ""
    name = head.get("nameWithOwner")
    return name if isinstance(name, str) else ""


def main() -> int:
    raw = os.environ.get("EVENT_JSON", "")
    repo = os.environ.get("REPO", "")
    event_name = os.environ.get("EVENT_NAME", "")
    try:
        event = json.loads(raw)
    except json.JSONDecodeError:
        print("trigger payload is not json", file=sys.stderr)
        return 1
    if not isinstance(event, dict):
        print("trigger payload is not an object", file=sys.stderr)
        return 1

    result = decide(event, event_name, repo, lookup_head)
    output = os.environ.get("GITHUB_OUTPUT")
    if not output:
        print("GITHUB_OUTPUT is not set", file=sys.stderr)
        return 1
    with open(output, "a", encoding="utf-8") as handle:
        for key in ("proceed", "model", "effort", "number", "label"):
            handle.write(f"{key}={result[key]}\n")
    print(
        f"proceed={result['proceed']} model={result['model']} effort={result['effort']} number={result['number']}",
        file=sys.stderr,
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
