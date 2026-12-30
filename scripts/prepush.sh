#!/usr/bin/env bash
set -euo pipefail

# Local pre-push gate: prettier on changed files, lint, typecheck, generated specs,
# the screen-pictures check, unit tests for each changed package, and, when migrations or
# rollbacks change, the web and scripts tests that read the schema. Paste the final summary
# block into the PR.
#
# --fast (pnpm prepush:fast) runs the same steps, but for unit tests it runs the tests related to
# the changed files and the sweep tests, in place of each changed package's whole suite.
# scripts/fast-tests.mjs lists them. CI still runs the whole suites on the pull request.

mode=full
command_name="pnpm prepush"
for arg in "$@"; do
  case "$arg" in
    --fast)
      mode=fast
      command_name="pnpm prepush:fast"
      ;;
    *)
      echo "prepush: unknown argument: $arg (usage: pnpm prepush, or pnpm prepush:fast)" >&2
      exit 2
      ;;
  esac
done

case "${NODE_OPTIONS:-}" in
  *--max-old-space-size=*) ;;
  *) export NODE_OPTIONS="${NODE_OPTIONS:+$NODE_OPTIONS }--max-old-space-size=4096" ;;
esac

start_all=$(date +%s)
head_sha=$(git rev-parse --short HEAD)

if git rev-parse --verify origin/main >/dev/null 2>&1; then
  base=$(git merge-base origin/main HEAD)
elif git rev-parse --verify main >/dev/null 2>&1; then
  base=$(git merge-base main HEAD)
else
  base=$(git rev-parse HEAD^)
fi
base_short=$(git rev-parse --short "$base")

# Collect changed files since merge-base (committed + staged + unstaged + untracked).
mapfile -t changed_files < <(
  {
    git -c core.quotePath=false diff --name-only --diff-filter=ACMR "$base"
    git -c core.quotePath=false ls-files --others --exclude-standard
  } | sort -u
)

existing_files=()
for f in "${changed_files[@]}"; do
  if [ -f "$f" ]; then
    existing_files+=("$f")
  fi
done

echo "==> prepush: comparing against ${base_short} (${#existing_files[@]} changed file(s))"

t0=$(date +%s)
echo "==> [1/6] prettier (changed files)"
if [ "${#existing_files[@]}" -gt 0 ]; then
  pnpm exec prettier --check --ignore-unknown --no-error-on-unmatched-pattern -- "${existing_files[@]}"
else
  echo "no changed files to check"
fi
t_prettier=$(($(date +%s) - t0))

t0=$(date +%s)
echo "==> [2/6] lint"
pnpm lint
t_lint=$(($(date +%s) - t0))

t0=$(date +%s)
echo "==> [3/6] typecheck"
pnpm typecheck
t_typecheck=$(($(date +%s) - t0))

t0=$(date +%s)
echo "==> [4/6] generated specs"
bash scripts/check-specs.sh
t_specs=$(($(date +%s) - t0))

# screen-pictures: refuse a push that changes a screen file (screen source under apps/web:
# components/, app/ pages and layouts, lib/v2/view/, lib/v2/copy/, and style files) without a
# changed reference picture in the same push, unless the last visual run on this head is green or
# PREPUSH_NO_PICTURE_CHANGE=<run id> names a CI run that proved 0 visual diffs for this tree.
t0=$(date +%s)
echo "==> [5/6] screen-pictures"
node scripts/check-screen-pictures.mjs "$base"
t_pictures=$(($(date +%s) - t0))

# fast mode: run each group of the plan from scripts/fast-tests.mjs. A group is a package's tests that
# run with the same flags, and it holds at least one file, so vitest never starts without a filter.
fast_tests() {
  local plan groups group pkg kind files flags counts
  plan=$(node scripts/fast-tests.mjs "$base" "$schema_changed")
  mapfile -t groups < <(printf '%s\n' "$plan" | awk -F '\t' 'NF == 4 && !seen[$1 FS $2]++ { print $1 FS $2 }')
  if [ "${#groups[@]}" -eq 0 ]; then
    echo "prepush: scripts/fast-tests.mjs listed no tests; refusing to pass" >&2
    exit 1
  fi
  tested_desc=""
  if [ "$schema_changed" -eq 1 ]; then schema_desc=""; fi
  for group in "${groups[@]}"; do
    pkg=${group%%$'\t'*}
    kind=${group#*$'\t'}
    mapfile -t files < <(printf '%s\n' "$plan" | awk -F '\t' -v p="$pkg" -v k="$kind" '$1 == p && $2 == k { print $3 }')
    case "$kind" in
      schema) flags=(--maxWorkers=2 --minWorkers=1) ;;
      serial) flags=(--no-file-parallelism) ;;
      *) flags=() ;;
    esac
    echo "+ pnpm --filter $pkg exec vitest run ${flags[*]:+${flags[*]} }--passWithNoTests=false (${#files[@]} $kind test file(s))"
    printf '    %s\n' "${files[@]}"
    pnpm --filter "$pkg" exec vitest run "${flags[@]}" --passWithNoTests=false "${files[@]}"
    if [ "$kind" = schema ]; then
      schema_desc="${schema_desc:+$schema_desc, }${pkg#@crawlmouse/} ${#files[@]} test file(s)"
    else
      counts=$(printf '%s\n' "$plan" | awk -F '\t' -v p="$pkg" -v k="$kind" \
        '$1 == p && $2 == k { n[$4]++ } END { printf "%d related, %d sweep", n["related"], n["sweep"] }')
      tested_desc="${tested_desc:+$tested_desc; }${pkg#@crawlmouse/}$([ "$kind" = serial ] && echo " serial" || true): $counts"
    fi
  done
  if [ "$run_templates" -eq 1 ]; then
    echo "+ pnpm test:templates"
    pnpm test:templates
    tested_desc="$tested_desc; email-templates"
  fi
}

t0=$(date +%s)
if [ "$mode" = fast ]; then
  echo "==> [6/6] unit tests related to changed files, and sweep tests"
else
  echo "==> [6/6] unit tests for changed packages"
fi
declare -A pkg_seen=()
pkg_list=()
run_templates=0

for f in "${changed_files[@]}"; do
  case "$f" in
    apps/web/*) pkg="@crawlmouse/web" ;;
    packages/engine/*) pkg="@crawlmouse/engine" ;;
    packages/types/*) pkg="@crawlmouse/types" ;;
    packages/worker/*) pkg="@crawlmouse/worker" ;;
    packages/timing/*) pkg="@crawlmouse/timing" ;;
    inngest/*) pkg="@crawlmouse/inngest" ;;
    # turbo.json: golive/env-scan.test.ts there fails on a listed variable with no class (#643).
    scripts/* | turbo.json) pkg="@crawlmouse/scripts" ;;
    infra/supabase/email-templates/*)
      run_templates=1
      pkg=""
      ;;
    *) pkg="" ;;
  esac
  if [ -n "$pkg" ] && [ -z "${pkg_seen[$pkg]:-}" ]; then
    pkg_seen["$pkg"]=1
    pkg_list+=("$pkg")
  fi
done

# A change under infra/supabase/migrations or infra/supabase/rollbacks, whether added, changed,
# deleted or renamed, committed or not.
schema_desc="not run (no migration or rollback changed)"
schema_changed=0
while IFS= read -r f; do
  case "$f" in
    infra/supabase/migrations/* | infra/supabase/rollbacks/*) schema_changed=1 ;;
    infra/supabase/email-templates/*) if [ "$mode" = fast ]; then run_templates=1; fi ;;
  esac
done < <(
  {
    git -c core.quotePath=false diff --name-only --no-renames "$base"
    git -c core.quotePath=false ls-files --others --exclude-standard
  } | sort -u
)

tested_desc=""
if [ "$mode" = fast ]; then
  fast_tests
elif [ "${#pkg_list[@]}" -eq 0 ] && [ "$run_templates" -eq 0 ]; then
  echo "no workspace package files changed; skipping package unit tests"
  tested_desc="none (no package files changed)"
else
  for pkg in "${pkg_list[@]}"; do
    echo "+ pnpm --filter $pkg test"
    pnpm --filter "$pkg" test
  done
  if [ "$run_templates" -eq 1 ]; then
    echo "+ pnpm test:templates"
    pnpm test:templates
  fi
  tested_desc="${pkg_list[*]}"
  if [ "$run_templates" -eq 1 ]; then
    tested_desc="${tested_desc:+$tested_desc }email-templates"
  fi
fi
# schema tests: a migration or rollback change changes the schema that web and scripts tests read,
# even when no package file changed (#638). Run those tests, unless the package's whole suite already
# ran above. scripts/schema-tests.mjs finds them from the tree. In fast mode they are a group of the
# plan that fast_tests ran.
if [ "$mode" = full ] && [ "$schema_changed" -eq 1 ]; then
  echo "==> migrations or rollbacks changed: unit tests that read the schema"
  schema_list=$(node scripts/schema-tests.mjs)
  schema_desc=""
  for entry in "web:@crawlmouse/web" "scripts:@crawlmouse/scripts"; do
    name=${entry%%:*}
    pkg=${entry#*:}
    mapfile -t files < <(printf '%s\n' "$schema_list" | awk -F '\t' -v p="$name" '$1 == p { print $2 }')
    if [ -n "${pkg_seen[$pkg]:-}" ]; then
      echo "$pkg: whole suite already ran above, including its ${#files[@]} schema tests"
      schema_desc="${schema_desc:+$schema_desc, }$name ${#files[@]} (in whole suite)"
    elif [ "${#files[@]}" -gt 0 ]; then
      echo "+ pnpm --filter $pkg exec vitest run --maxWorkers=2 --minWorkers=1 (${#files[@]} test file(s) that read the schema)"
      pnpm --filter "$pkg" exec vitest run --maxWorkers=2 --minWorkers=1 "${files[@]}"
      schema_desc="${schema_desc:+$schema_desc, }$name ${#files[@]} test file(s)"
    fi
  done
fi

t_tests=$(($(date +%s) - t0))
t_total=$(($(date +%s) - start_all))

echo ""
echo "=== PREPUSH GATE PASSED ==="
echo "command: ${command_name}"
echo "head: ${head_sha} (base: ${base_short}, changed files: ${#existing_files[@]})"
echo "prettier: PASS (${t_prettier}s)"
echo "lint: PASS (${t_lint}s)"
echo "typecheck: PASS (${t_typecheck}s)"
echo "specs: PASS (${t_specs}s)"
echo "screen-pictures: PASS (${t_pictures}s)"
echo "unit tests [${tested_desc}]: PASS (${t_tests}s)"
echo "schema tests [$schema_desc]: PASS"
echo "total: ${t_total}s"
