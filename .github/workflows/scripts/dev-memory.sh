#!/usr/bin/env bash
# Records the visual job's memory, so a dev-server restart can be read from the job log (note 164).
#   dev-memory.sh start <log>   print the runner's memory and CPUs, then sample every 10 s in the
#                               background: MemAvailable, and the RSS of each `next-server` process.
#   dev-memory.sh report <log>  stop the sampler and print: the peak RSS, the lowest MemAvailable,
#                               every server restart (a new next-server pid) with the last sample
#                               of the server it replaced, and Next's own restart events from
#                               apps/web/.next/trace (heapUsed and the heap limit at the restart).
# Next 15.5 restarts `next dev` when, after a request, V8's used heap exceeds 80% of its limit
# (dist/server/lib/start-server.js); the requests in flight then end in ERR_EMPTY_RESPONSE.
set -uo pipefail
cmd=${1:?start or report}
log=${2:?log path}

case "$cmd" in
  start)
    echo "runner: $(awk '/MemTotal/ {printf "%.1f GB", $2/1048576}' /proc/meminfo) memory, $(nproc) CPUs"
    # tests/visual/playwright.config.ts gives next dev a heap of 75% of memory (HEAP_MB).
    awk '/MemTotal/ {h = int($2/1024*0.75); printf "next dev heap limit: %d MB; Next restarts it when used heap passes %d MB\n", h, h*0.8}' /proc/meminfo
    : >"$log"
    (
      while true; do
        avail=$(awk '/MemAvailable/ {print $2}' /proc/meminfo)
        # `next-server (vX)` is the title Next gives the dev server process; read from /proc, since
        # the Playwright image is not promised to carry `ps`.
        t=$(date -u +%H:%M:%S) n=0
        for d in /proc/[0-9]*; do
          case "$({ tr '\0' ' ' <"$d/cmdline"; } 2>/dev/null)" in
            next-server*)
              rss=$(awk '/^VmRSS/ {print $2}' "$d/status" 2>/dev/null)
              echo "$t avail_kb=$avail pid=${d#/proc/} rss_kb=${rss:-0}" >>"$log"
              n=1
              ;;
          esac
        done
        [ "$n" = 1 ] || echo "$t avail_kb=$avail pid=- rss_kb=0" >>"$log"
        sleep 10
      done
    ) </dev/null >/dev/null 2>&1 &
    echo $! >"$log.pid"
    ;;
  report)
    [ -f "$log.pid" ] && kill "$(cat "$log.pid")" 2>/dev/null
    [ -s "$log" ] || { echo "dev-memory: no samples"; exit 0; }
    awk '
      { split($2, a, "="); split($3, p, "="); split($4, r, "=")
        if (min == "" || a[2] < min) min = a[2]
        if (r[2] > peak) { peak = r[2]; peakt = $1 }
        if (p[2] != "-" && prev != "" && p[2] != prev) { printf "restart: %s, the server before it last sampled at %s\n", $1, last }
        if (p[2] != "-") { prev = p[2]; last = $0 } }
      END { printf "next-server peak RSS: %.2f GB at %s; lowest MemAvailable: %.2f GB\n", peak/1048576, peakt, min/1048576 }
    ' "$log"
    trace=.next/trace
    if [ -f "$trace" ]; then
      grep -o '"name":"server-restart-close-to-memory-threshold"[^}]*}[^}]*}' "$trace" \
        | grep -o '"memory\.[a-zA-Z]*":"[0-9]*"' \
        | awk -F'"' '{printf "trace %s: %.2f GB\n", $2, $4/1073741824}' || true
    fi
    ;;
  *)
    echo "dev-memory.sh: start or report" >&2
    exit 2
    ;;
esac
