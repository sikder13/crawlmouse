#!/usr/bin/env bash
set -euo pipefail

# CI's fail-fast checks (the `preflight` job of .github/workflows/ci.yml), the route types `next build`
# checks, and the tests that police the whole repository, in UTC as CI runs them. It prints one line
# per step and stops at the first failure with that step's output. It runs no whole unit suite and no
# `next build`, one heavy process at a time, and fits 2 cores and 7 GB.
#
# Commit first: the generated-spec step fails on any uncommitted change under docs/, and gitleaks
# reads commits only.

cd "$(dirname "${BASH_SOURCE[0]}")/.."
export TZ=UTC NEXT_TELEMETRY_DISABLED=1 TURBO_TELEMETRY_DISABLED=1
case "${NODE_OPTIONS:-}" in
  *--max-old-space-size=*) ;;
  *) export NODE_OPTIONS="${NODE_OPTIONS:+$NODE_OPTIONS }--max-old-space-size=4500" ;;
esac

# Tests whose subject is the repository, not one module. security/access-matrix.test.ts is one too; it
# is left to CI and `pnpm prepush:fast`, because it alone takes about three minutes here.
# security/source-sweeps.test.ts runs the cut inventory (crawled-text-cut-guard.test.ts) and the analytics
# registry's test, so neither is listed.
web_guards=(
  __tests__/client-import-graph.test.ts
  __tests__/dashboard-import-graph.test.ts
  __tests__/docs-withdrawn-claims.test.ts
  __tests__/identify-person-mount.test.ts
  __tests__/links-read-guard.test.ts
  __tests__/login-return-scan.test.ts
  __tests__/no-lookbehind-in-client.test.ts
  __tests__/page-metadata-guard.test.ts
  __tests__/refusal-gate-import-graph-guard.test.ts
  __tests__/router-refresh-guard.test.ts
  __tests__/security-advisory-guard.test.ts
  __tests__/v1-inventory.test.ts
  __tests__/security/ci-workflow.test.ts
  __tests__/security/route-policy.test.ts
  __tests__/security/source-sweeps.test.ts
  __tests__/security/workflow-concurrency.test.ts
  __tests__/v2/account-control-names.test.tsx
  __tests__/v2/detail-loading-boundaries.test.ts
  __tests__/v2/no-noindex.test.tsx
  __tests__/v2/no-published-ips.test.ts
  __tests__/v2/page-cap-guard.test.ts
  __tests__/v2/preview-guard-env.test.ts
  __tests__/v2/preview-guard.test.ts
  __tests__/v2/preview-paid-up.test.ts
  __tests__/v2/v1-leftovers-guard.test.ts
  __tests__/v2/visual-part.test.ts
  __tests__/v2/visual-theme-pin.test.ts
  __tests__/v2/zone-sweep.test.tsx
  'app/(v2-kept)/kept-guard.test.ts'
  components/no-nested-interactive.test.ts
  lib/auth/flags-readers.test.ts
  lib/v2/view/plus-sign-guard.test.ts
  lib/v2/view/rail-developer-sweep.test.ts
  lib/v2/view/whole-scores.test.ts
)
script_guards=(
  golive/env-scan.test.ts
  golive/launch-day.test.ts
)

log=$(mktemp)
trap 'rm -f "$log"' EXIT

# step <name> <function>: one line when it passes, the line and the step's output when it fails. The
# function runs in its own shell, where errexit still holds (it is off inside an `if`).
step() {
  local start status
  start=$(date +%s)
  set +e
  (
    set -euo pipefail
    "$2"
  ) >"$log" 2>&1
  status=$?
  set -e
  if [ "$status" -ne 0 ]; then
    echo "FAIL  $1 ($(($(date +%s) - start))s)"
    cat "$log"
    exit 1
  fi
  echo "ok    $1 ($(($(date +%s) - start))s)"
}

prettier_changed() {
  local base f files=()
  base=$(git merge-base origin/main HEAD)
  while IFS= read -r f; do
    if [ -f "$f" ]; then files+=("$f"); fi
  done < <(
    {
      git -c core.quotePath=false diff --name-only --diff-filter=ACMR "$base"
      git -c core.quotePath=false ls-files --others --exclude-standard
    } | sort -u
  )
  if [ "${#files[@]}" -eq 0 ]; then return 0; fi
  pnpm exec prettier --check --ignore-unknown --no-error-on-unmatched-pattern -- "${files[@]}"
}

lint() { pnpm exec turbo run lint --concurrency=1; }

# Next writes the route types under apps/web/.next/types, which apps/web/tsconfig.json includes. Turbo
# does not see them change, so the web package is checked directly and not from its cache.
route_types() {
  cd apps/web
  set -a
  # shellcheck source=/dev/null
  . ./.env.ci
  set +a
  pnpm exec next typegen
}
typecheck() {
  pnpm exec turbo run typecheck --concurrency=1 --filter='!@crawlmouse/web'
  pnpm --filter @crawlmouse/web typecheck
}

specs() { CHECK_SPECS_JOBS=1 bash scripts/check-specs.sh; }

secrets() { gitleaks git --redact --verbose --no-banner --exit-code 1 .; }

guard_tests() {
  export NODE_OPTIONS=--max-old-space-size=2500
  local run=(exec vitest run --maxWorkers=2 --minWorkers=1 --passWithNoTests=false) f
  # Vitest passes over a file name that matches nothing, so a moved guard would drop out unseen.
  for f in "${web_guards[@]/#/apps/web/}" "${script_guards[@]/#/scripts/}"; do
    if [ ! -f "$f" ]; then
      echo "guard test missing: $f (update the list in scripts/gate.sh)"
      return 1
    fi
  done
  pnpm --filter @crawlmouse/web "${run[@]}" "${web_guards[@]}"
  pnpm --filter @crawlmouse/scripts "${run[@]}" "${script_guards[@]}"
}

step 'prettier (files changed against origin/main)' prettier_changed
step 'lint' lint
step 'route types' route_types
step 'typecheck' typecheck
step 'generated specs' specs
if command -v gitleaks >/dev/null 2>&1; then
  step 'gitleaks' secrets
else
  echo 'skip  gitleaks (not installed here; CI runs it)'
fi
step "guard tests ($((${#web_guards[@]} + ${#script_guards[@]})) files)" guard_tests
echo "gate passed: $(git rev-parse --short HEAD)"
