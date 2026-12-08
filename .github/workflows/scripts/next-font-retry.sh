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
# Usage: next-font-retry.sh <command> [args...]
set -uo pipefail

attempts="${NEXT_FONT_ATTEMPTS:-4}"
# Seconds a run may go on after the line before it is stopped: a build that has failed exits by itself.
grace="${NEXT_FONT_GRACE_S:-5}"
pattern='An error occurred in `next/font`|Failed to download `[^`]+` from Google Fonts'
log="$(mktemp)"
trap 'rm -f "$log"' EXIT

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
      kill -INT -- "-$pid" 2>/dev/null
      for _ in $(seq 60); do kill -0 "$pid" 2>/dev/null || break; sleep 1; done
      kill -KILL -- "-$pid" 2>/dev/null
      break
    fi
    sleep 1
  done
  wait "$pid"
  status=$?
  if grep -qE "$pattern" "$log"; then font=1; fi

  if [ "$font" -eq 0 ]; then exit "$status"; fi
  if [ "$attempt" -ge "$attempts" ]; then
    echo "::error::next/font could not fetch from Google Fonts in $attempts attempts"
    exit 1
  fi
  attempt=$((attempt + 1))
  echo "next-font-retry: next/font fetch failed; attempt $attempt of $attempts" >&2
  sleep "${NEXT_FONT_PAUSE_S:-10}"
done
