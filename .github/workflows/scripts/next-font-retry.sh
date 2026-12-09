#!/usr/bin/env bash
# Runs a command that compiles the app with next/font/google, and runs it again when, and only when,
# the font fetch from Google Fonts failed (CTO notes 104 and 108). CI only: visitors get the fonts
# from the deployment's own files, which this does not touch.
#
# A failed fetch shows up in two ways:
#   - next build stops with "An error occurred in `next/font`" (for example "Cannot read properties
#     of null (reading '1')", runs 48172223911 and 48140807770);
#   - next dev logs "Failed to download `<family>` from Google Fonts. Using fallback font instead."
#     and carries on, so every page it then serves is drawn in the fallback face. That run is
#     stopped as soon as the line appears, and counts as a failure, not as a pass in the wrong type.
# Either one is retried, up to NEXT_FONT_ATTEMPTS attempts in all (default 4: the first run and up to
# three retries). Any other failure ends the step with the command's own exit status, as before.
#
#
# A stopped attempt is stopped whole. Playwright starts its webServer (next dev) in a process group
# of its own, so a signal to the attempt's group alone left next dev running and holding its port,
# and the next attempt could not start ("http://localhost:3130/v2-preview is already used", run
# 48212718011, visual-shard (4,1)). So every process in the attempt's tree, and the group each one
# leads, is stopped; and before the next attempt, the ports in NEXT_FONT_PORTS (space separated) are
# freed of any process still listening on them, which also reaches one that left the tree.
#
# Usage: next-font-retry.sh <command> [args...]
set -uo pipefail

attempts="${NEXT_FONT_ATTEMPTS:-4}"
# Seconds a run may go on after the line before it is stopped: a build that has failed exits by itself.
grace="${NEXT_FONT_GRACE_S:-5}"
pattern='An error occurred in `next/font`|Failed to download `[^`]+` from Google Fonts'
log="$(mktemp)"
trap 'rm -f "$log"' EXIT

# "pid ppid pgid" of every process, from /proc/<pid>/stat (no ps: the image need not have it). The
# command name sits in parentheses and may hold spaces, so the fields are read after the last ")".
procs() {
  local f line rest
  for f in /proc/[0-9]*/stat; do
    line=$(cat "$f" 2>/dev/null) || continue
    rest=${line##*) }
    # rest: state ppid pgrp ...
    set -- $rest
    echo "${f//[^0-9]/} $2 $3"
  done
}

# The pid and every descendant of it.
tree() {
  procs | awk -v root="$1" '
    { parent[$1] = $2 }
    END {
      keep[root] = 1; changed = 1
      while (changed) { changed = 0; for (p in parent) if (!(p in keep) && (parent[p] in keep)) { keep[p] = 1; changed = 1 } }
      for (p in keep) print p
    }'
}

# Each pid's process group.
groups_of() {
  local want=" $* "
  procs | while read -r p _ g; do case "$want" in *" $p "*) echo "$g" ;; esac; done | sort -u
}

# Pids that listen on TCP port $1, read from /proc so that it needs nothing the image may lack.
listeners() {
  local hex inodes ino fd
  hex=$(printf '%04X' "$1")
  # State 0A is LISTEN; field 10 is the socket's inode.
  inodes=$(awk -v h=":$hex" '$2 ~ h"$" && $4 == "0A" { print $10 }' /proc/net/tcp /proc/net/tcp6 2>/dev/null | sort -u)
  [ -n "$inodes" ] || return 0
  for fd in /proc/[0-9]*/fd/*; do
    ino=$(readlink "$fd" 2>/dev/null) || continue
    for i in $inodes; do
      if [ "$ino" = "socket:[$i]" ]; then echo "${fd#/proc/}" | cut -d/ -f1; fi
    done
  done | sort -u
}

# Signal $1 to each pid in the rest, and to the group of each.
signal_all() {
  local sig="$1" g p
  shift
  for g in $(groups_of "$@"); do kill "-$sig" -- "-$g" 2>/dev/null; done
  for p in "$@"; do kill "-$sig" "$p" 2>/dev/null; done
}

# Stop the attempt's processes: INT, up to 60 seconds for them to go, then KILL.
stop_all() {
  local alive p
  [ "$#" -gt 0 ] || return 0
  signal_all INT "$@"
  for _ in $(seq 60); do
    alive=0
    for p in "$@"; do kill -0 "$p" 2>/dev/null && alive=1; done
    [ "$alive" -eq 0 ] && return 0
    sleep 1
  done
  signal_all KILL "$@"
}

# Free NEXT_FONT_PORTS before another attempt, and fail if a port is still held.
free_ports() {
  local port held
  for port in ${NEXT_FONT_PORTS:-}; do
    held=$(listeners "$port")
    if [ -n "$held" ]; then
      echo "next-font-retry: port $port is still held by $(echo $held); stopping it" >&2
      # shellcheck disable=SC2086
      stop_all $held
    fi
    for _ in $(seq 30); do [ -z "$(listeners "$port")" ] && break; sleep 1; done
    if [ -n "$(listeners "$port")" ]; then
      echo "::error::next-font-retry: port $port is still in use; the next attempt cannot start"
      exit 1
    fi
  done
}

attempt=1
while :; do
  : >"$log"
  # Its own process group, so a run in the fallback face is stopped with everything it started.
  setsid bash -c 'set -o pipefail; log="$1"; shift; "$@" 2>&1 | tee -a "$log"' _ "$log" "$@" &
  pid=$!

  font=0
  seen_at=''
  while kill -0 "$pid" 2>/dev/null; do
    if [ -z "$seen_at" ] && grep -qE "$pattern" "$log"; then seen_at=$SECONDS; fi
    if [ -n "$seen_at" ] && [ $((SECONDS - seen_at)) -ge "$grace" ]; then
      echo "next-font-retry: a next/font fetch failed; stopping this attempt" >&2
      # shellcheck disable=SC2046
      stop_all $(tree "$pid")
      break
    fi
    sleep 1
  done
  wait "$pid"
  status=$?
  if grep -qE "$pattern" "$log"; then font=1; fi

  if [ "$font" -eq 0 ]; then exit "$status"; fi
  if [ "$attempt" -ge "$attempts" ]; then
    # The step's later commands (Propose baselines) start the same server on the same port.
    free_ports
    echo "::error::next/font could not fetch from Google Fonts in $attempts attempts"
    exit 1
  fi
  free_ports
  attempt=$((attempt + 1))
  echo "next-font-retry: next/font fetch failed; attempt $attempt of $attempts" >&2
  sleep "${NEXT_FONT_PAUSE_S:-10}"
done
