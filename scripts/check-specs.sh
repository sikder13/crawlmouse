#!/usr/bin/env bash
set -euo pipefail

# Run every generated-spec writer (CHECK_SPECS_JOBS at a time, 6 unless set) and verify committed
# docs match the code.
generators=(
  "pnpm --filter @crawlmouse/web exec tsx __tests__/v2/generate-spec.ts"
  "pnpm --filter @crawlmouse/web exec tsx __tests__/helpers/write-01-accounts-spec.ts"
  "pnpm --filter @crawlmouse/web exec tsx __tests__/helpers/write-03-billing-spec.ts"
  "pnpm --filter @crawlmouse/web exec tsx __tests__/helpers/write-06-check-tables-spec.ts"
  "pnpm --filter @crawlmouse/web exec tsx __tests__/helpers/write-06b-data-foundations-spec.ts"
  "pnpm --filter @crawlmouse/web exec tsx __tests__/helpers/write-06c-trial-function-spec.ts"
  "pnpm --filter @crawlmouse/web exec tsx lib/v2/pipeline/write-spec.ts"
  "pnpm --filter @crawlmouse/types exec tsx src/v2/spec/write.ts"
  "pnpm --filter @crawlmouse/worker spec"
  "pnpm --filter @crawlmouse/engine exec tsx src/v2/access/write-spec.ts"
  "pnpm --filter @crawlmouse/engine exec tsx src/v2/detectors/write-spec.ts"
  "pnpm --filter @crawlmouse/engine exec tsx src/v2/diff/write-spec.ts"
  "pnpm --filter @crawlmouse/engine exec tsx src/v2/build/write-spec.ts"
  "pnpm --filter @crawlmouse/engine exec tsx src/v2/grade/write-spec.ts"
  "pnpm --filter @crawlmouse/engine exec tsx src/v2/packets/write-spec.ts"
  "pnpm --filter @crawlmouse/engine exec tsx src/v2/render/write-spec.ts"
)

max_jobs=${CHECK_SPECS_JOBS:-6}
pids=()
failed=0

for cmd in "${generators[@]}"; do
  echo "+ $cmd"
  bash -c "$cmd" &
  pids+=("$!")
  if [ "${#pids[@]}" -ge "$max_jobs" ]; then
    for pid in "${pids[@]}"; do
      if ! wait "$pid"; then failed=1; fi
    done
    pids=()
    if [ "$failed" -ne 0 ]; then exit 1; fi
  fi
done

for pid in "${pids[@]}"; do
  if ! wait "$pid"; then failed=1; fi
done
if [ "$failed" -ne 0 ]; then exit 1; fi

git diff --exit-code -- docs
