import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { builtinModules } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import {
  KEEP,
  SKIP,
  VISUAL,
  needsSecurity,
  needsVisual,
  parseChanged,
  runsVisual,
  skippable,
} from '../../../../.github/workflows/scripts/changes.mjs';
import tailwindConfig from '../../tailwind.config';
import { requiredChecks } from '../helpers/required-checks';

// CI's trigger, CodeQL's condition, and when the visual shards, security-browser and zap-baseline
// run (.github/workflows/ci.yml, .github/workflows/scripts/changes.mjs). The workflow is parsed with
// the `yaml` package, which reads YAML 1.2: the key `on` is the string "on", as GitHub reads it,
// where a YAML 1.1 parser would read the boolean true. The `visual` job's script is executed.

const REPO = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../../..');
const CI_FILE = join(REPO, '.github/workflows/ci.yml');

type Step = {
  name?: string;
  uses?: string;
  run?: string;
  with?: Record<string, unknown>;
  env?: Record<string, string>;
};
type Job = {
  needs?: string | string[];
  if?: string;
  steps?: Step[];
  outputs?: Record<string, string>;
};
const ci = parse(readFileSync(CI_FILE, 'utf8')) as {
  on: unknown;
  concurrency: { group: string; 'cancel-in-progress': boolean | string };
  jobs: Record<string, Job>;
};

function job(name: string): Job {
  const j = ci.jobs[name];
  if (!j) throw new Error(`ci.yml has no job ${name}`);
  return j;
}

function needs(name: string): string[] {
  const n = job(name).needs;
  return n === undefined ? [] : Array.isArray(n) ? n : [n];
}

describe('ci.yml triggers', () => {
  it('runs on pushes to main, a pull request opened, reopened, marked ready or pushed to, a dispatch, and nightly', () => {
    expect(ci.on).toEqual({
      push: { branches: ['main'] },
      pull_request: { types: ['opened', 'reopened', 'ready_for_review', 'synchronize'] },
      workflow_dispatch: {
        inputs: {
          visual: {
            description:
              'Run the visual set (the shards, security-browser, ZAP) as if a pull request were open',
            type: 'boolean',
            default: false,
          },
        },
      },
      schedule: [{ cron: '0 3 * * *' }],
    });
  });

  it('keys its concurrency group on the ref; on main pushes share one group and the nightly and a dispatch keep their own', () => {
    expect(ci.concurrency.group).toBe(
      "ci-${{ github.ref }}${{ github.ref == 'refs/heads/main' && github.event_name != 'push' && format('-{0}', github.run_id) || '' }}",
    );
  });

  it('never cancels a running run on main, and cancels an older run of any other ref', () => {
    expect(ci.concurrency['cancel-in-progress']).toBe("${{ github.ref != 'refs/heads/main' }}");
  });

  // Pushes to a branch other than main start no run, so a pull request's later pushes are tested by
  // its `synchronize` run. Each head gets one run, not a push run and a pull_request run.
  it('runs on a pull request when it is opened, reopened, marked ready or pushed to', () => {
    expect((ci.on as { pull_request: { types: string[] } }).pull_request.types).toEqual([
      'opened',
      'reopened',
      'ready_for_review',
      'synchronize',
    ]);
  });

  it('runs on a push only to main', () => {
    expect((ci.on as { push: { branches: string[] } }).push.branches).toEqual(['main']);
  });
});

describe('codeql', () => {
  it('runs only while the repository is public, and not on the nightly run', () => {
    expect(job('codeql').if).toBe(
      "${{ github.event_name != 'schedule' && !github.event.repository.private }}",
    );
  });

  it('uploads its results from every run', () => {
    const analyze = (job('codeql').steps ?? []).find((s) =>
      s.uses?.startsWith('github/codeql-action/analyze@'),
    );
    expect(analyze?.with?.upload).toBe('always');
  });
});

describe('the changes job and the jobs it gates', () => {
  it('checks out the full history without credentials, at the pinned checkout', () => {
    const [checkout] = job('changes').steps ?? [];
    // lint is a thin gate backed by preflight and checks nothing out, so the pinned checkout is
    // the one preflight uses.
    const preflightCheckout = (job('preflight').steps ?? [])[0];
    expect(checkout?.uses).toBe(preflightCheckout?.uses);
    expect(checkout?.with).toEqual({ 'fetch-depth': 0, 'persist-credentials': false });
  });

  it('may read pull requests and workflow runs, and nothing else beyond the contents', () => {
    expect((job('changes') as { permissions?: unknown }).permissions).toEqual({
      contents: 'read',
      'pull-requests': 'read',
      actions: 'read',
    });
  });

  it('outputs gate, visual and security from its decide step, and runs changes.mjs on the merge-base diff', () => {
    expect(job('changes').outputs).toEqual({
      gate: '${{ steps.decide.outputs.gate }}',
      visual: '${{ steps.decide.outputs.visual }}',
      security: '${{ steps.decide.outputs.security }}',
    });
    const decide = (job('changes').steps ?? []).find((s) => (s as { id?: string }).id === 'decide');
    expect(decide?.run).toContain('git merge-base origin/main HEAD');
    expect(decide?.run).toContain('--no-renames');
    expect(decide?.run).toContain('node .github/workflows/scripts/changes.mjs');
  });

  it('visual-shard runs only when visual is true', () => {
    expect(needs('visual-shard')).toContain('changes');
    expect(job('visual-shard').if).toBe("needs.changes.outputs.visual == 'true'");
  });

  it.each(['security-browser', 'zap-baseline'])('%s runs only when security is true', (name) => {
    expect(needs(name)).toContain('changes');
    expect(job(name).if).toBe("needs.changes.outputs.security == 'true'");
  });

  // Run 43280365648: shard 6 reached a 60-minute limit (45.4 min of checks, then "Propose
  // baselines" cancelled at 13.8 min) and shard 1 took 55.7 min, so a failing run left no artifact.
  it('gives each visual shard 90 minutes, so a failing shard can still propose its baselines', () => {
    expect((job('visual-shard') as { 'timeout-minutes'?: number })['timeout-minutes']).toBe(90);
  });

  // Q51 (CC-31): one `next dev` holding every preview route crossed Next's restart line while
  // warming, so each shard runs once per share of the routes, on its own runner (tests/visual/part.ts).
  // Two shares were enough until part 1 of shard 2 crossed the same line mid-run (CC-45 question 009:
  // run 44960197647, "approaching the used memory threshold, restarting"), so there are three.
  describe('the visual shards split the preview routes in nine', () => {
    const shard = job('visual-shard') as Job & { strategy?: { matrix?: Record<string, unknown> } };
    const step = (name: string) => {
      const found = (shard.steps ?? []).find((s) => s.name === name);
      if (!found) throw new Error(`visual-shard has no step ${name}`);
      return found;
    };

    it('has a part axis of six beside the three shards', () => {
      expect(shard.strategy?.matrix?.shard).toEqual([1, 2, 3]);
      expect(shard.strategy?.matrix?.part).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    });

    it.each(['Visual, layout and accessibility checks', 'Propose baselines from this run'])(
      '"%s" checks the job\'s share, so it proposes for the tests it ran',
      (name) => {
        expect(step(name).env?.VISUAL_PART).toBe('${{ matrix.part }}/9');
      },
    );

    it('leaves the production-build steps to their own jobs, which run beside the shards', () => {
      const names = (shard.steps ?? []).map((s) => s.name);
      for (const n of [
        'Production build for the budgets',
        'Runner probe',
        'Performance budgets, on next start',
        'Production checks, on next start',
        'Upload the flake register row',
        'On any Vercel environment the previews are a 404',
      ]) {
        expect(names).not.toContain(n);
      }
      const namesOf = (j: string) => (job(j).steps ?? []).map((s) => s.name);
      expect(namesOf('visual-production-build')).toContain('Production build for the budgets');
      expect(namesOf('visual-performance')).toEqual(
        expect.arrayContaining([
          'Runner probe',
          'Performance budgets, on next start',
          'Upload the flake register row',
        ]),
      );
      expect(namesOf('visual-production-checks')).toEqual(
        expect.arrayContaining([
          'Production checks, on next start',
          'On any Vercel environment the previews are a 404',
        ]),
      );
      // The budgets measure the page alone: they keep a runner of their own.
      expect(namesOf('visual-performance')).not.toContain('Production checks, on next start');
      for (const j of ['visual-performance', 'visual-production-checks']) {
        expect(needs(j)).toContain('visual-production-build');
      }
    });

    it('runs the specs that do not loop over the previews in visual-once, and not in the route shards', () => {
      const checks = (shard.steps ?? []).find(
        (s) => s.name === 'Visual, layout and accessibility checks',
      );
      expect(checks?.env?.VISUAL_ROUTES_ONLY).toBe('1');
      const once = job('visual-once') as Job & {
        strategy?: { matrix?: { include?: { group: string; shard: number; shards: number }[] } };
      };
      expect(once.strategy?.matrix?.include).toEqual([
        { group: 'motion', shard: 1, shards: 2 },
        { group: 'motion', shard: 2, shards: 2 },
        { group: 'pages', shard: 1, shards: 1 },
        { group: 'small', shard: 1, shards: 1 },
      ]);
    });

    it('names each artifact by its shard and its part, so the shares do not collide', () => {
      expect(step('Upload proposed baselines and diffs').with?.name).toBe(
        'visual-${{ github.run_id }}-${{ github.run_attempt }}-shard${{ matrix.shard }}-part${{ matrix.part }}',
      );
    });
  });

  it('security-browser and zap-baseline still need the build', () => {
    expect(needs('security-browser')).toEqual(['build', 'changes', 'fast-checks']);
    expect(needs('zap-baseline')).toEqual(['build', 'changes', 'fast-checks']);
  });

  it('the required visual check needs both, and always runs', () => {
    expect(needs('visual')).toEqual([
      'changes',
      'visual-shard',
      'visual-once',
      'visual-production-build',
      'visual-performance',
      'visual-production-checks',
    ]);
    expect(job('visual').if).toBe('${{ always() }}');
  });

  // The ruleset requires a check named exactly `visual`. When the gate defers a push, the job takes
  // another name, so that run reports no check named `visual`: the commit's pull_request run reports
  // it, or, with no pull request open, the requirement stays unmet.
  // Only an explicit `deferred` renames it: a changes job that failed leaves the name `visual`, and
  // the rule below fails it.
  it('is named visual unless the gate deferred the visual set', () => {
    expect((job('visual') as { name?: string }).name).toBe(
      "${{ needs.changes.outputs.gate == 'deferred' && 'visual (deferred: not up for merge, or another run reports it)' || 'visual' }}",
    );
  });
});

describe('the build artifact security-browser and zap-baseline start', () => {
  // "Re-run failed jobs" re-runs those two without the build that passed, so their download must
  // name what the build of an earlier attempt uploaded: a name keyed on the run, not the attempt
  // (run 42671166085, attempt 2, failed on "Artifact not found" when it was keyed on the attempt).
  // A full re-run builds again under the same name, which the upload must be allowed to replace.
  function artifactSteps(jobName: string, action: 'upload-artifact' | 'download-artifact') {
    return (job(jobName).steps ?? []).filter(
      (s) =>
        s.uses?.startsWith(`actions/${action}@`) && String(s.with?.name).startsWith('next-build-'),
    );
  }
  const uploads = artifactSteps('build', 'upload-artifact');
  const consumers = ['security-browser', 'zap-baseline'] as const;

  it('is uploaded once by build, named by the run id alone, and may be replaced', () => {
    expect(uploads).toHaveLength(1);
    expect(uploads[0]!.with?.name).toBe('next-build-${{ github.run_id }}');
    expect(uploads[0]!.with?.overwrite).toBe(true);
  });

  it.each(consumers)('%s downloads exactly the name build uploads', (consumer) => {
    const downloads = artifactSteps(consumer, 'download-artifact');
    expect(downloads).toHaveLength(1);
    expect(downloads[0]!.with?.name).toBe(uploads[0]!.with?.name);
  });

  it('no job downloads an artifact whose name reads the attempt', () => {
    const offenders = Object.entries(ci.jobs).flatMap(([name, j]) =>
      (j.steps ?? [])
        .filter((s) => s.uses?.startsWith('actions/download-artifact@'))
        .filter((s) => /run_attempt/i.test(String(s.with?.name ?? '')))
        .map(() => name),
    );
    expect(offenders).toEqual([]);
  });
});

describe('the rule the required visual check applies', () => {
  const [step] = job('visual').steps ?? [];

  it('reads the results of every visual job, and the gate, through env', () => {
    expect(step?.env).toEqual({
      SHARDS: '${{ needs.visual-shard.result }}',
      ONCE: '${{ needs.visual-once.result }}',
      PROD_BUILD: '${{ needs.visual-production-build.result }}',
      PERF: '${{ needs.visual-performance.result }}',
      PROD_CHECKS: '${{ needs.visual-production-checks.result }}',
      CHANGES: '${{ needs.changes.result }}',
      VISUAL: '${{ needs.changes.outputs.visual }}',
      GATE: '${{ needs.changes.outputs.gate }}',
    });
  });

  // The once jobs, the production build, the budgets and the production checks run under the same
  // condition as the shards, so unless a case says otherwise they end as the shards did.
  function rule(
    SHARDS: string,
    CHANGES: string,
    VISUAL: string,
    GATE = 'open',
    others: { once?: string; prodBuild?: string; perf?: string; prodChecks?: string } = {},
  ) {
    return spawnSync('bash', ['-c', step?.run ?? 'exit 99'], {
      env: {
        NODE_ENV: 'test',
        PATH: process.env.PATH ?? '/usr/bin:/bin',
        SHARDS,
        ONCE: others.once ?? SHARDS,
        PROD_BUILD: others.prodBuild ?? SHARDS,
        PERF: others.perf ?? SHARDS,
        PROD_CHECKS: others.prodChecks ?? SHARDS,
        CHANGES,
        VISUAL,
        GATE,
      },
      encoding: 'utf8',
    });
  }

  // The passing triples, written out: the shards passed (whatever `changes` reported), or they
  // were skipped because `changes` passed and said visual=false. Every other triple fails.
  // shards=success with changes other than success cannot occur (the shards need changes); those
  // triples are listed only because the rule, as written, passes them.
  const PASSING = new Set([
    'success/success/true',
    'success/success/false',
    'success/success/',
    'success/failure/true',
    'success/failure/false',
    'success/failure/',
    'success/cancelled/true',
    'success/cancelled/false',
    'success/cancelled/',
    'success/skipped/true',
    'success/skipped/false',
    'success/skipped/',
    'skipped/success/false',
  ]);

  const RESULTS = ['success', 'failure', 'cancelled', 'skipped'];
  const cases = RESULTS.flatMap((shards) =>
    RESULTS.flatMap((changes) =>
      ['true', 'false', ''].map((visual) => [shards, changes, visual] as const),
    ),
  );

  it.each(cases)('shards=%s changes=%s visual=%j', (shards, changes, visual) => {
    const r = rule(shards, changes, visual);
    expect(r.status, r.stdout + r.stderr).not.toBeNull();
    expect(r.status === 0, r.stdout + r.stderr).toBe(PASSING.has(`${shards}/${changes}/${visual}`));
  });

  it.each([
    ['skipped', 'failure', ''],
    ['skipped', 'cancelled', ''],
    ['skipped', 'success', 'true'],
    ['skipped', 'success', ''],
    ['failure', 'success', 'true'],
    ['cancelled', 'success', 'true'],
  ])('fails, naming why: shards=%s changes=%s visual=%j', (shards, changes, visual) => {
    const r = rule(shards, changes, visual);
    expect(r.status).not.toBeNull();
    expect(r.status).toBe(1);
    expect(r.stdout).toMatch(/^::error::/m);
  });

  // The gate changes the job's name (above), never its verdict: the name is what keeps a deferred
  // push from satisfying the ruleset.
  it.each(cases)(
    'gives one verdict under every gate: shards=%s changes=%s visual=%j',
    (s, c, v) => {
      const verdicts = ['open', 'deferred', ''].map((g) => rule(s, c, v, g).status);
      expect(verdicts.every((x) => x !== null)).toBe(true);
      expect(new Set(verdicts).size).toBe(1);
    },
  );

  it('says why the shards did not run when the gate deferred them', () => {
    const r = rule('skipped', 'success', 'false', 'deferred');
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('the gate deferred the shards');
  });
});

describe('changes.mjs', () => {
  it('pins the skip list and its exceptions', () => {
    expect(SKIP).toEqual([
      'docs/**',
      '*.md',
      'infra/**',
      'scripts/**',
      'packages/worker/**',
      'fixtures/qa-lab/**',
      'tests/journeys/**',
      'evidence/**',
      '**/*.test.ts',
      '**/*.test.tsx',
      '**/__tests__/**',
      '.github/workflows/db-*.yml',
      '.github/workflows/nightly.yml',
      '.github/workflows/builder.yml',
      '.github/CODEOWNERS',
      '.github/ISSUE_TEMPLATE/**',
      '.github/pull_request_template.md',
      '.claude/**',
      '.github/workflows/worker-production.yml',
      'tests/load/**',
      '.github/workflows/worker-staging.yml',
      '.github/workflows/scripts/**',
      'osv-scanner.toml',
      '.gitleaksignore',
      'renovate.json',
    ]);
    expect(KEEP).toEqual([
      'docs/design/**',
      'tests/visual/**',
      'packages/types/**',
      'packages/engine/**',
      'packages/timing/**',
      'apps/web/app/**',
      'apps/web/components/**',
      'apps/web/__tests__/security/browser/**',
      '.github/workflows/scripts/changes.mjs',
      '**/package.json',
    ]);
  });

  it.each([
    ['docs only', ['docs/ops/db-migrations.md', 'README.md'], false],
    ['docs and a lib file', ['docs/ops/a.md', 'apps/web/lib/x.ts'], true],
    ['a web test file', ['apps/web/foo.test.ts'], false],
    ['a web component test, which Tailwind scans', ['apps/web/components/v2/x.test.tsx'], true],
    ['a route test, which Tailwind scans', ['apps/web/app/api/health/route.test.ts'], true],
    ['a lib test', ['apps/web/lib/x.test.ts'], false],
    ['a folder only ending in __tests__', ['apps/web/lib/x__tests__/a.ts'], true],
    ['a test file at the root', ['a.test.ts'], false],
    ['a web __tests__ file', ['apps/web/__tests__/v2/a.ts'], false],
    ['a security-browser spec', ['apps/web/__tests__/security/browser/headers.pw.ts'], true],
    ['a visual spec', ['tests/visual/a.spec.ts'], true],
    ['a visual baseline', ['tests/visual/__snapshots__/a.png'], true],
    ['a locked design screen', ['docs/design/v2/screens/Final-Crawl.dc.html'], true],
    ['nothing at all', [], true],
    ['ci.yml', ['.github/workflows/ci.yml'], true],
    ['the setup action', ['.github/actions/setup/action.yml'], true],
    ['the lockfile', ['pnpm-lock.yaml'], true],
    ['the root manifest', ['package.json'], true],
    ['a manifest under a skipped directory', ['inngest/package.json'], true],
    ['the CI env file', ['apps/web/.env.ci'], true],
    ['changes.mjs itself', ['.github/workflows/scripts/changes.mjs'], true],
    ['the sarif gate', ['.github/workflows/scripts/sarif-gate.mjs'], false],
    [
      'a QA lab page',
      ['fixtures/qa-lab/sites/large/index.html', 'fixtures/qa-lab/generate.mjs'],
      false,
    ],
    [
      'a staging journey',
      ['tests/journeys/j2-competitors.spec.ts', 'tests/journeys/lib/pro.ts'],
      false,
    ],
    ['a manifest in the QA lab', ['fixtures/qa-lab/package.json'], true],
    ['a journey and a visual spec', ['tests/journeys/a.spec.ts', 'tests/visual/a.spec.ts'], true],
    ['a production workflow', ['.github/workflows/db-apply-prod.yml'], false],
    ['an engine test', ['packages/engine/src/a.test.ts'], true],
    ['a worker source file', ['packages/worker/src/a.ts'], false],
    ['an inngest source file, which API routes import', ['inngest/audit.ts'], true],
    ['an inngest test', ['inngest/audit.test.ts'], false],
    ['a markdown file below the root', ['apps/web/README.md'], true],
    ['a prefix of scripts/ that is not scripts/', ['scripts-x/a'], true],
    ['a prefix of docs/ that is not docs/', ['docsx/a'], true],
    ['a prefix of docs/design that is not it', ['docs/designs/a.md'], false],
    ['a prefix of evidence/', ['evidencex/a'], true],
    ['a file named like a test, not ending in one', ['apps/web/lib/a.test.ts.bak'], true],
  ])('security: %s', (_label, files, want) => {
    expect(needsSecurity(files)).toBe(want);
  });

  it('pins the visual list', () => {
    expect(VISUAL).toEqual([
      'apps/web/app/**',
      'apps/web/components/**',
      'apps/web/lib/v2/view/**',
      'apps/web/middleware.ts',
      'apps/web/**/*.css',
      'apps/web/styles/**',
      'apps/web/app/globals.css',
      'apps/web/tailwind.config.ts',
      'apps/web/postcss.config.mjs',
      'apps/web/lib/brand.ts',
      'apps/web/lib/fonts.ts',
      'apps/web/lib/marketing-fonts.ts',
      'apps/web/lib/font-files/**',
      'apps/web/public/**',
      'apps/web/lib/v2/copy/**',
      'apps/web/lib/v2/copy-registry.ts',
      'apps/web/lib/seo/site-copy.ts',
      'apps/web/lib/v2/words.ts',
      'apps/web/lib/v2/help/copy.ts',
      'apps/web/lib/blog/copy-edits.ts',
      'apps/web/lib/blog/ruled-copy.ts',
      'apps/web/lib/refusal-copy.ts',
      'apps/web/components/v2/screens/continue/continue-copy.ts',
      'apps/web/components/v2/screens/login/login-copy.ts',
      'apps/web/components/v2/screens/signup/door-copy.ts',
      'apps/web/app/audit/[id]/_lib/failure-copy.ts',
      'apps/web/lib/fixtures/v2/**',
      'apps/web/lib/v2/fixtures.ts',
      'apps/web/lib/v2/fixture-names.ts',
      'apps/web/components/audit/__fixtures__/**',
      'apps/web/components/dashboard/__fixtures__/**',
      'apps/web/app/(v2-preview)/**',
      'tests/visual/**',
      'docs/design/**',
      '**/package.json',
      'pnpm-lock.yaml',
      'pnpm-workspace.yaml',
      'apps/web/next.config.mjs',
      '.github/workflows/ci.yml',
      '.github/workflows/scripts/changes.mjs',
      'packages/engine/**',
      'packages/types/**',
      'packages/timing/**',
      'apps/web/lib/v2/mail/templates/**',
      'apps/web/lib/v2/mail/layout.ts',
      'apps/web/lib/v2/mail/links.ts',
      'apps/web/lib/v2/mail/escape.ts',
      'apps/web/lib/v2/mail/after-trial.ts',
      'apps/web/lib/v2/mail/headers.ts',
      'apps/web/lib/v2/mail/types.ts',
      'apps/web/lib/v2/mail/unsubscribe.ts',
      'apps/web/lib/v2/mail/unsubscribe-token.ts',
      'apps/web/lib/v2/mail/flags.ts',
      'apps/web/lib/theme-boot.ts',
      'apps/web/lib/v2/account/theme.ts',
      'apps/web/lib/v2/account/session-theme.ts',
      'apps/web/lib/v2/global-error-style.ts',
      'apps/web/lib/report-brand.ts',
      'apps/web/lib/v2/share-fonts.ts',
      'apps/web/lib/v2/reports/fonts/**',
      'apps/web/lib/v2/social-card.tsx',
      'apps/web/lib/v2/social-metadata.ts',
      'apps/web/lib/og-report-model.ts',
      'apps/web/lib/og-card-cache.ts',
      'apps/web/lib/logo-precheck.ts',
      'apps/web/lib/logo-upload.ts',
      'apps/web/lib/logo-validation.ts',
      'apps/web/lib/white-label-save.ts',
      'apps/web/lib/v2/map-layout.ts',
      'apps/web/lib/v2/map-layout.worker.ts',
      'apps/web/lib/v2/layout-scheduler.ts',
      'apps/web/lib/v2/map-cap.ts',
      'apps/web/lib/v2/map-label.ts',
      'apps/web/lib/v2/generated-graph.ts',
      'apps/web/lib/v2/motion.ts',
      'apps/web/lib/v2/segment-motion.ts',
      'apps/web/lib/v2/player.ts',
      'apps/web/lib/v2/progress.ts',
      'apps/web/lib/v2/recording.ts',
      'apps/web/lib/v2/recordings.ts',
      'apps/web/lib/v2/synthesise.ts',
      'apps/web/lib/v2/whole-record.ts',
      'apps/web/lib/v2/real-audit.ts',
      'apps/web/lib/blog/**',
      'apps/web/lib/v2/help/**',
      'apps/web/lib/legal/**',
      'apps/web/lib/v2/support/**',
      'apps/web/lib/seo/ai-readiness-checker.ts',
      'apps/web/lib/seo/faq.ts',
      'apps/web/lib/seo/jsonld.tsx',
      'apps/web/lib/seo/page-dates.ts',
      'apps/web/lib/v2/ops/health.ts',
      'apps/web/lib/platforms.ts',
      'apps/web/lib/leaderboard.ts',
      'apps/web/lib/badge-report.ts',
      'apps/web/lib/html-escape.ts',
      'apps/web/lib/v2/format.ts',
      'apps/web/lib/v2/sentences.ts',
      'apps/web/lib/v2/letters.ts',
      'apps/web/lib/v2/packet-text.ts',
      'apps/web/lib/v2/host-breaks.ts',
      'apps/web/lib/v2/hostname.ts',
      'apps/web/lib/v2/dataset-lookups.ts',
      'apps/web/lib/v2/fix-page.ts',
      'apps/web/lib/v2/recheck.ts',
      'apps/web/lib/v2/sitemap-cap.ts',
      'apps/web/lib/v2/session-header.ts',
      'apps/web/lib/v2/session-cookie.ts',
      'apps/web/lib/v2/account/session-header-read.ts',
      'apps/web/lib/v2/features.ts',
      'apps/web/lib/feature-switch.ts',
      'apps/web/lib/v2/ai-letter.ts',
      'apps/web/lib/v2/readable-point.ts',
      'apps/web/lib/v2/fair-rules.ts',
      'apps/web/lib/v2/rewrites.ts',
      'apps/web/lib/v2/rewrite-target.ts',
      'apps/web/lib/v2/cutover.ts',
      'apps/web/lib/v2/unavailable.ts',
      'apps/web/lib/url-display.ts',
      'apps/web/lib/impact-label.ts',
      'apps/web/lib/report-content.ts',
      'apps/web/lib/numeric.ts',
      'apps/web/lib/domain.ts',
      'apps/web/lib/site-url.ts',
      'apps/web/lib/share-url.ts',
      'apps/web/lib/safe-next-path.ts',
      'apps/web/lib/failure-classification.ts',
      'apps/web/lib/audit-view-state.ts',
      'apps/web/lib/audit-v2.ts',
      'apps/web/lib/audit-activity.ts',
      'apps/web/lib/audit-stats.ts',
      'apps/web/lib/findings.ts',
      'apps/web/lib/graph-assembly.ts',
      'apps/web/lib/conversion-from-fixes.ts',
      'apps/web/lib/ai-readiness-packets.ts',
      'apps/web/lib/audit-stream-projection.ts',
      'apps/web/lib/audit-columns.ts',
      'apps/web/lib/audits.ts',
      'apps/web/lib/use-audit-stream.ts',
      'apps/web/lib/audit-stream-wiring.ts',
      'apps/web/lib/dashboard.ts',
      'apps/web/lib/dashboard-report-settings.ts',
      'apps/web/lib/report-snapshot.ts',
      'apps/web/lib/report-row.ts',
      'apps/web/lib/reports.ts',
      'apps/web/lib/report-visibility.ts',
      'apps/web/lib/report-owner-probe.ts',
      'apps/web/lib/mint-snapshot.ts',
      'apps/web/lib/mint-share.ts',
      'apps/web/lib/claim-report.ts',
      'apps/web/lib/visibility-save.ts',
      'apps/web/lib/submit-audit.ts',
      'apps/web/lib/notify-submit.ts',
      'apps/web/lib/verify-start.ts',
      'apps/web/lib/consent.ts',
      'apps/web/lib/analytics/consent-control.ts',
      'apps/web/lib/turnstile-client.ts',
      'apps/web/lib/turnstile-policy.ts',
      'apps/web/lib/trpc/Provider.tsx',
      'apps/web/lib/trpc/client.ts',
      'apps/web/lib/security/headers.mjs',
      'apps/web/lib/security/route-policy.ts',
      'apps/web/lib/security/same-origin.ts',
      'apps/web/lib/auth/constants.ts',
      'apps/web/lib/auth/flags.ts',
      'apps/web/lib/auth/mask-email.ts',
      'apps/web/lib/auth/login-path.ts',
      'apps/web/lib/auth/site-host.ts',
      'apps/web/lib/auth/site-limit.ts',
      'apps/web/lib/auth/trial-variant.ts',
      'apps/web/lib/auth/continue-intent.ts',
      'apps/web/lib/billing/prices.ts',
      'apps/web/lib/billing/catalog.ts',
      'apps/web/lib/billing/plan-card.ts',
      'apps/web/lib/billing/flags.ts',
      'apps/web/lib/billing/checkout-refusal.ts',
      'apps/web/lib/billing/cancel.ts',
      'apps/web/lib/billing/portal-v2.ts',
      'apps/web/lib/billing/state-machine.ts',
      'apps/web/lib/billing/state-machine-sites.ts',
      'apps/web/lib/billing/request-body.ts',
      'apps/web/lib/billing/v1-purchases.ts',
      'apps/web/lib/entitlement-v2.ts',
      'apps/web/lib/entitlement.ts',
      'apps/web/lib/pro.ts',
      'apps/web/lib/tier.ts',
      'apps/web/lib/limits.ts',
      'apps/web/lib/crawl-pause.ts',
      'apps/web/lib/v2/pricing/read.ts',
      'apps/web/lib/v2/pricing/used-trial.ts',
      'apps/web/lib/v2/account/email-change-page.ts',
      'apps/web/lib/v2/account/email-change-read.ts',
      'apps/web/lib/v2/account/email-change-answer.ts',
      'apps/web/lib/v2/account/link-cookie.ts',
      'apps/web/lib/v2/account/profile.ts',
      'apps/web/lib/v2/account/route.ts',
      'apps/web/lib/v2/account/tokens.ts',
      'apps/web/lib/v2/account/viewer.ts',
      'apps/web/lib/v2/account/viewer-read.ts',
      'apps/web/lib/v2/account/viewer-cookie.ts',
      'apps/web/lib/v2/account/seat-pick.ts',
      'apps/web/lib/v2/account/fix-rows.ts',
      'apps/web/lib/v2/account/fixes.ts',
      'apps/web/lib/v2/account/card.ts',
      'apps/web/lib/v2/account/crawl-crumb.ts',
      'apps/web/lib/v2/account/dataset.ts',
      'apps/web/lib/v2/account/pages.ts',
      'apps/web/lib/v2/account/rows.ts',
      'apps/web/lib/v2/account/settings-dataset.ts',
      'apps/web/lib/v2/account/settings-pages.ts',
      'apps/web/lib/v2/account/full-render-view.ts',
      'apps/web/lib/v2/account/full-render.ts',
      'apps/web/lib/v2/account/deletion-link.ts',
      'apps/web/lib/v2/account/deletion-plan.ts',
      'apps/web/lib/v2/account/public-links.ts',
      'apps/web/lib/v2/account/slack-failure.ts',
      'apps/web/lib/v2/account/ticket-limits.ts',
      'apps/web/lib/v2/account/trial-consent.ts',
      'apps/web/lib/v2/account/alert-rules.ts',
      'apps/web/lib/v2/account/site-check.ts',
      'apps/web/lib/v2/agency/gates.ts',
      'apps/web/lib/v2/agency/guard.ts',
      'apps/web/lib/v2/agency/confirm-bounds.ts',
      'apps/web/lib/v2/agency/extras-bounds.ts',
      'apps/web/lib/v2/agency/extras.ts',
      'apps/web/lib/v2/agency/schedules.ts',
      'apps/web/lib/v2/agency/schedules-link-view.ts',
      'apps/web/lib/v2/agency/seats.ts',
      'apps/web/lib/v2/agency/client-reports-read.ts',
      'apps/web/lib/v2/competitors/snapshot.ts',
      'apps/web/lib/v2/monitor/alert-rules.ts',
      'apps/web/lib/v2/monitor/alert-defaults.ts',
      'apps/web/lib/v2/ops/actions.ts',
      'apps/web/lib/v2/ops/console-view.ts',
      'apps/web/lib/v2/ops/search.ts',
      'apps/web/lib/v2/reports/build-snapshot.ts',
      'apps/web/lib/v2/reports/snapshot.ts',
      'apps/web/lib/v2/reports/client-report-doc.ts',
      'apps/web/lib/v2/reports/generate.ts',
      'apps/web/lib/v2/reports/generate-doc.ts',
      'apps/web/lib/v2/reports/csv.ts',
      'apps/web/lib/v2/reports/file-name.ts',
      'apps/web/lib/v2/reports/publishable.ts',
      'apps/web/lib/v2/reports/share.ts',
      'apps/web/lib/v2/reports/share-control.ts',
      'apps/web/lib/v2/reports/share-doc.ts',
      'apps/web/lib/v2/reports/share-gone.ts',
      'apps/web/lib/v2/reports/share-proof.ts',
      'apps/web/lib/v2/reports/share-expiry.ts',
      'apps/web/lib/v2/reports/pdf.ts',
      'apps/web/lib/v2/reports/pdf-layout.ts',
      'apps/web/lib/v2/pipeline/anonymous-expiry.ts',
      'apps/web/lib/v2/pipeline/big-audits.ts',
      'apps/web/lib/v2/pipeline/big-line.ts',
      'apps/web/lib/v2/pipeline/deploy-bucket.ts',
      'apps/web/lib/v2/pipeline/limits.ts',
      'apps/web/lib/v2/pipeline/rows.ts',
      'apps/web/lib/v2/pipeline/public.ts',
      'apps/web/lib/v2/pipeline/load.ts',
      'apps/web/lib/v2/pipeline/load-for.ts',
      'apps/web/lib/v2/pipeline/load-fixes.ts',
      'apps/web/lib/v2/pipeline/page-cap.ts',
      'apps/web/lib/v2/pipeline/cancel-cause.ts',
      'apps/web/lib/v2/pipeline/redeploy.ts',
      'apps/web/lib/v2/pipeline/robots-miss.ts',
      'apps/web/lib/v2/pipeline/statuses.ts',
      'apps/web/lib/v2/pipeline/keep-held.ts',
      'apps/web/lib/v2/pipeline/stream.ts',
      'apps/web/lib/v2/pipeline/account-clock.ts',
      'apps/web/lib/v2/pipeline/types.ts',
      'inngest/check-events.ts',
      'apps/web/.env.ci',
      'apps/web/tsconfig.json',
      'tsconfig.base.json',
      '.nvmrc',
      '.github/actions/setup/**',
      '.github/workflows/scripts/next-font-retry.sh',
      '.github/workflows/scripts/dev-memory.sh',
      'apps/web/lib/build-checks.mjs',
      'apps/web/scripts/prebuild.mjs',
      'apps/web/instrumentation-client.ts',
    ]);
  });

  it.each([
    ['docs only', ['docs/ops/db-migrations.md', 'README.md'], false],
    ['a lib file off the visual list', ['docs/ops/a.md', 'apps/web/lib/x.ts'], false],
    ['an inngest source file', ['inngest/audit.ts'], false],
    ['a security-browser spec', ['apps/web/__tests__/security/browser/headers.pw.ts'], false],
    ['a web test file', ['apps/web/foo.test.ts'], false],
    ['a worker source file', ['packages/worker/src/a.ts'], false],
    ['the sarif gate', ['.github/workflows/scripts/sarif-gate.mjs'], false],
    ['a prefix of docs/design that is not it', ['docs/designs/a.md'], false],
    ['a prefix of packages/engine that is not it', ['packages/engines/a.ts'], false],
    ['a stylesheet outside apps/web', ['docs/a.css'], false],
    ['a route', ['apps/web/app/page.tsx'], true],
    ['a web component test, which Tailwind scans', ['apps/web/components/v2/x.test.tsx'], true],
    ['a view model', ['apps/web/lib/v2/view/a.ts'], true],
    ['the middleware', ['apps/web/middleware.ts'], true],
    ['a stylesheet anywhere in apps/web', ['apps/web/lib/a/b.css'], true],
    ['a stylesheet at the top of apps/web', ['apps/web/a.css'], true],
    ['a style file', ['apps/web/styles/v2/a.ts'], true],
    ['a public asset', ['apps/web/public/a.svg'], true],
    ['a copy file', ['apps/web/lib/v2/copy/a.ts'], true],
    ['a fixture', ['apps/web/lib/fixtures/v2/a.ts'], true],
    ['a visual spec', ['tests/visual/a.spec.ts'], true],
    ['a visual baseline', ['tests/visual/__snapshots__/a.png'], true],
    ['a locked design screen', ['docs/design/v2/screens/Final-Crawl.dc.html'], true],
    ['the root manifest', ['package.json'], true],
    ['a manifest anywhere', ['inngest/package.json'], true],
    ['the lockfile', ['pnpm-lock.yaml'], true],
    ['the workspace file', ['pnpm-workspace.yaml'], true],
    ['the Next config', ['apps/web/next.config.mjs'], true],
    ['ci.yml', ['.github/workflows/ci.yml'], true],
    ['changes.mjs itself', ['.github/workflows/scripts/changes.mjs'], true],
    ['an engine source file', ['packages/engine/src/a.ts'], true],
    ['an engine test', ['packages/engine/src/a.test.ts'], true],
    ['a types source file', ['packages/types/src/a.ts'], true],
    ['a timing source file', ['packages/timing/src/a.ts'], true],
    ['a lib file and a route', ['apps/web/lib/x.ts', 'apps/web/app/page.tsx'], true],
    ['nothing at all', [], true],
  ])('visual: %s', (_label, files, want) => {
    expect(needsVisual(files)).toBe(want);
  });

  it.each(VISUAL.filter((glob) => !glob.includes('*')).map((path) => [path]))(
    'visual: %s, a file that exists, runs the visual jobs',
    (path) => {
      expect(existsSync(join(REPO, path))).toBe(true);
      expect(needsVisual([path])).toBe(true);
    },
  );

  it("reads Tailwind's content as folder globs, so the cases below are not vacuous", () => {
    expect(tailwindConfig.content).toEqual(['./app/**/*.{ts,tsx}', './components/**/*.{ts,tsx}']);
  });

  it.each((tailwindConfig.content as string[]).map((glob) => [glob]))(
    "keeps test files under Tailwind's content glob %s",
    (glob) => {
      expect(glob).toMatch(/^\.\/[a-z][\w-]*\/\*\*\//);
      const dir = join('apps/web', glob.slice(0, glob.indexOf('/**')))
        .split(sep)
        .join('/');
      expect(dir).toMatch(/^apps\/web\/[a-z]/);
      expect(skippable(`${dir}/x.test.tsx`)).toBe(false);
      expect(skippable(`${dir}/x.test.ts`)).toBe(false);
      expect(skippable(`${dir}/__tests__/a.tsx`)).toBe(false);
      expect(runsVisual(`${dir}/x.test.tsx`)).toBe(true);
      expect(runsVisual(`${dir}/x.test.ts`)).toBe(true);
      expect(runsVisual(`${dir}/__tests__/a.tsx`)).toBe(true);
    },
  );

  it('reads NUL-separated paths (keeping a newline inside a name), else lines', () => {
    expect(parseChanged('a\0b c\0')).toEqual(['a', 'b c']);
    expect(parseChanged('a\nb\0c\0')).toEqual(['a\nb', 'c']);
    expect(parseChanged('a\nb\n')).toEqual(['a', 'b']);
  });

  function cli(stdin: string) {
    return spawnSync(process.execPath, [join(REPO, '.github/workflows/scripts/changes.mjs')], {
      input: stdin,
      encoding: 'utf8',
    });
  }

  it.each([
    ['a docs-only diff', 'docs/a.md\0README.md\0', 'visual=false\nsecurity=false'],
    ['a lib diff', 'docs/a.md\0apps/web/lib/x.ts\0', 'visual=false\nsecurity=true'],
    ['a rendering diff', 'docs/a.md\0apps/web/app/page.tsx\0', 'visual=true\nsecurity=true'],
    ['an empty diff', '', 'visual=true\nsecurity=true'],
  ])('as a CLI, prints only the output lines on stdout for %s', (_label, stdin, line) => {
    const r = cli(stdin);
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toBe(`${line}\n`);
  });

  it('as a CLI, names the files that forced a run on stderr', () => {
    expect(cli('docs/a.md\0apps/web/lib/x.ts\0').stderr).toContain('apps/web/lib/x.ts');
    expect(cli('docs/a.md\0apps/web/app/page.tsx\0').stderr).toMatch(
      /run the visual jobs:\n {2}apps\/web\/app\/page\.tsx/,
    );
  });
});

// The changes job's decide step, run in bash with a stub git on PATH that records its arguments.
describe("the changes job's decide step", () => {
  const decide = (job('changes').steps ?? []).find((s) => (s as { id?: string }).id === 'decide');

  it('reads the event, the dispatch input and the branch through env', () => {
    expect(decide?.env).toEqual({
      REF: '${{ github.ref }}',
      EVENT: '${{ github.event_name }}',
      DISPATCH_VISUAL: '${{ inputs.visual }}',
      DRAFT: '${{ github.event.pull_request.draft }}',
      BRANCH: '${{ github.ref_name }}',
      SHA: '${{ github.sha }}',
      OWNER: '${{ github.repository_owner }}',
      REPO: '${{ github.repository }}',
      GH_TOKEN: '${{ github.token }}',
    });
  });

  function run(opts: {
    ref: string;
    mergeBaseFails?: boolean;
    diff?: string[];
    event?: string;
    dispatchVisual?: string;
    /** github.event.pull_request.draft, as the expression renders it. */
    draft?: string;
    /** What the stub `gh` prints for the open pull requests, or 'fail' to exit 1. */
    openPrs?: string;
    /** What it prints for this commit's pull_request runs, or 'fail' to exit 1. */
    prRuns?: string;
  }) {
    const dir = mkdtempSync(join(tmpdir(), 'ci-changes-'));
    const bin = join(dir, 'bin');
    spawnSync('mkdir', ['-p', bin]);
    const ghLog = join(dir, 'gh.log');
    writeFileSync(
      join(bin, 'gh'),
      [
        '#!/usr/bin/env bash',
        `{ printf '%s\\037' "$@"; printf '\\n'; } >> '${ghLog}'`,
        'case "$*" in',
        `  *actions/workflows/ci.yml/runs*) ${opts.prRuns === 'fail' ? 'exit 1' : `printf '%s\\n' '${opts.prRuns ?? '0'}'`} ;;`,
        `  *) ${opts.openPrs === 'fail' ? 'exit 1' : `printf '%s\\n' '${opts.openPrs ?? '0'}'`} ;;`,
        'esac',
        '',
      ].join('\n'),
    );
    chmodSync(join(bin, 'gh'), 0o755);
    const log = join(dir, 'git.log');
    writeFileSync(join(dir, 'diff'), (opts.diff ?? []).map((f) => `${f}\0`).join(''));
    writeFileSync(
      join(bin, 'git'),
      [
        '#!/usr/bin/env bash',
        // One line per call, its arguments separated by the unit separator, so argv is exact.
        `{ printf '%s\\037' "$@"; printf '\\n'; } >> '${log}'`,
        'args=("$@")',
        'while [ "${args[0]}" = -c ]; do args=("${args[@]:2}"); done',
        'case "${args[0]}" in',
        `  merge-base) ${opts.mergeBaseFails ? 'exit 128' : 'echo 0123456789abcdef'} ;;`,
        `  diff) cat '${join(dir, 'diff')}' ;;`,
        '  *) exit 2 ;;',
        'esac',
        '',
      ].join('\n'),
    );
    chmodSync(join(bin, 'git'), 0o755);
    const output = join(dir, 'output');
    writeFileSync(output, '');
    const r = spawnSync('bash', ['-e', '-c', decide?.run ?? 'exit 99'], {
      cwd: REPO,
      env: {
        NODE_ENV: 'test',
        PATH: `${bin}:${dirname(process.execPath)}:/usr/bin:/bin`,
        REF: opts.ref,
        EVENT: opts.event ?? 'push',
        DISPATCH_VISUAL: opts.dispatchVisual ?? '',
        DRAFT: opts.draft ?? '',
        BRANCH: opts.ref.replace(/^refs\/heads\//, ''),
        SHA: 'feedc0de',
        OWNER: 'owner',
        REPO: 'owner/repo',
        GITHUB_OUTPUT: output,
        RUNNER_TEMP: dir,
      },
      encoding: 'utf8',
    });
    const read = (file: string) =>
      existsSync(file)
        ? readFileSync(file, 'utf8')
            .split('\n')
            .filter((line) => line !== '')
            .map((line) => line.split('\x1f').slice(0, -1))
        : [];
    return { r, output: readFileSync(output, 'utf8'), calls: read(log), gh: read(ghLog) };
  }

  const OPEN_PR = { openPrs: '1' };

  it('on main, opens the gate with visual=true without asking git or GitHub anything', () => {
    for (const event of ['push', 'workflow_dispatch', 'schedule']) {
      const { r, output, calls, gh } = run({ ref: 'refs/heads/main', event });
      expect(r.status, r.stdout + r.stderr).toBe(0);
      expect(output).toBe('gate=open\nvisual=true\nsecurity=true\n');
      expect(calls).toEqual([]);
      expect(gh).toEqual([]);
    }
  });

  it("asks GitHub for open pull requests whose head is this branch, then for this commit's pull_request runs", () => {
    const { gh } = run({ ref: 'refs/heads/build/x', diff: ['docs/a.md'], ...OPEN_PR });
    expect(gh).toEqual([
      [
        'api',
        '-X',
        'GET',
        'repos/owner/repo/pulls',
        '-f',
        'state=open',
        '-f',
        'head=owner:build/x',
        '--jq',
        'length',
      ],
      [
        'api',
        '-X',
        'GET',
        'repos/owner/repo/actions/workflows/ci.yml/runs',
        '-f',
        'event=pull_request',
        '-f',
        'branch=build/x',
        '-f',
        'head_sha=feedc0de',
        '--jq',
        '.total_count',
      ],
    ]);
  });

  // Opening a pull request starts a pull_request run on the head a push run already runs. The push
  // run leaves the visual set to it, so the set runs once per head; nothing is cancelled (PR #125).
  it('on a push whose commit has a pull_request run, defers the visual set to it and diffs nothing', () => {
    for (const prRuns of ['1', '2']) {
      const { r, output, calls } = run({
        ref: 'refs/heads/x',
        diff: ['apps/web/app/page.tsx'],
        ...OPEN_PR,
        prRuns,
      });
      expect(r.status, r.stdout + r.stderr).toBe(0);
      expect(output, prRuns).toBe('gate=deferred\nvisual=false\nsecurity=false\n');
      expect(calls, prRuns).toEqual([]);
    }
  });

  it('on a push whose commit has no pull_request run, the path filter decides as before', () => {
    const rendering = run({
      ref: 'refs/heads/x',
      diff: ['apps/web/app/page.tsx'],
      ...OPEN_PR,
      prRuns: '0',
    });
    expect(rendering.output).toBe('gate=open\nvisual=true\nsecurity=true\n');
    const docs = run({ ref: 'refs/heads/x', diff: ['docs/a.md'], ...OPEN_PR, prRuns: '0' });
    expect(docs.output).toBe('gate=open\nvisual=false\nsecurity=false\n');
  });

  it('keeps the gate open with a warning when the pull_request runs cannot be read, or read as nonsense', () => {
    for (const prRuns of ['fail', '', 'null', '1 2', '-1']) {
      const { r, output } = run({
        ref: 'refs/heads/x',
        diff: ['apps/web/app/page.tsx'],
        ...OPEN_PR,
        prRuns,
      });
      expect(r.status, r.stdout + r.stderr).toBe(0);
      expect(output, prRuns).toBe('gate=open\nvisual=true\nsecurity=true\n');
      expect(r.stdout, prRuns).toMatch(/^::warning::.*pull request runs/m);
    }
  });

  it('asks about pull_request runs only on a push: not on a pull request event or a dispatch', () => {
    const pr = run({
      ref: 'refs/pull/7/merge',
      event: 'pull_request',
      diff: ['apps/web/app/page.tsx'],
      prRuns: '1',
    });
    expect(pr.output).toBe('gate=open\nvisual=true\nsecurity=true\n');
    expect(pr.gh).toEqual([]);
    const dispatch = run({
      ref: 'refs/heads/x',
      event: 'workflow_dispatch',
      dispatchVisual: 'false',
      diff: ['apps/web/app/page.tsx'],
      ...OPEN_PR,
      prRuns: '1',
    });
    expect(dispatch.output).toBe('gate=open\nvisual=true\nsecurity=true\n');
    expect(dispatch.gh.map((c) => c[3])).toEqual(['repos/owner/repo/pulls']);
  });

  it('on a push with no open pull request, defers: visual=false, and diffs nothing', () => {
    const { r, output, calls } = run({ ref: 'refs/heads/x', diff: ['apps/web/app/page.tsx'] });
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(output).toBe('gate=deferred\nvisual=false\nsecurity=false\n');
    expect(calls).toEqual([]);
  });

  it('on a dispatch with visual false and no open pull request, defers as a push does', () => {
    const { output } = run({
      ref: 'refs/heads/x',
      event: 'workflow_dispatch',
      dispatchVisual: 'false',
      diff: ['apps/web/app/page.tsx'],
    });
    expect(output).toBe('gate=deferred\nvisual=false\nsecurity=false\n');
  });

  it('on a pull request event, opens the gate without asking GitHub; the path filter decides', () => {
    const rendering = run({
      ref: 'refs/pull/7/merge',
      event: 'pull_request',
      diff: ['apps/web/app/page.tsx'],
    });
    expect(rendering.output).toBe('gate=open\nvisual=true\nsecurity=true\n');
    expect(rendering.gh).toEqual([]);
    const docs = run({ ref: 'refs/pull/7/merge', event: 'pull_request', diff: ['docs/a.md'] });
    expect(docs.output).toBe('gate=open\nvisual=false\nsecurity=false\n');
  });

  it('on a dispatch with visual true, opens the gate without asking GitHub', () => {
    const { output, gh } = run({
      ref: 'refs/heads/x',
      event: 'workflow_dispatch',
      dispatchVisual: 'true',
      diff: ['apps/web/app/page.tsx'],
    });
    expect(output).toBe('gate=open\nvisual=true\nsecurity=true\n');
    expect(gh).toEqual([]);
  });

  it('opens the gate with a warning when GitHub cannot be asked, or answers nonsense', () => {
    for (const openPrs of ['fail', '', 'null', '1 2']) {
      const { r, output } = run({ ref: 'refs/heads/x', diff: ['apps/web/app/page.tsx'], openPrs });
      expect(r.status, r.stdout + r.stderr).toBe(0);
      expect(output, openPrs).toBe('gate=open\nvisual=true\nsecurity=true\n');
      expect(r.stdout, openPrs).toMatch(/^::warning::/m);
    }
  });

  it('when merge-base fails, outputs visual=true with a warning and diffs nothing', () => {
    const { r, output, calls } = run({ ref: 'refs/heads/x', mergeBaseFails: true, ...OPEN_PR });
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(output).toBe('gate=open\nvisual=true\nsecurity=true\n');
    expect(r.stdout).toMatch(/^::warning::/m);
    expect(calls).toEqual([['merge-base', 'origin/main', 'HEAD']]);
  });

  it('with an open pull request on a docs-only branch, outputs visual=false', () => {
    const { r, output } = run({
      ref: 'refs/heads/x',
      diff: ['docs/a.md', 'README.md'],
      ...OPEN_PR,
    });
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(output).toBe('gate=open\nvisual=false\nsecurity=false\n');
  });

  it('with an open pull request on a branch that changes rendering, outputs visual=true', () => {
    const { r, output } = run({
      ref: 'refs/heads/x',
      diff: ['docs/a.md', 'apps/web/app/page.tsx'],
      ...OPEN_PR,
    });
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(output).toBe('gate=open\nvisual=true\nsecurity=true\n');
  });

  it('on a pull request that changes only a lib file off the visual list, skips visual and keeps security', () => {
    const { r, output } = run({
      ref: 'refs/pull/7/merge',
      event: 'pull_request',
      draft: 'false',
      diff: ['apps/web/lib/x.ts'],
    });
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(output).toBe('gate=open\nvisual=false\nsecurity=true\n');
  });

  it('diffs the whole branch against the merge-base, NUL-separated, with renames split', () => {
    const { calls } = run({ ref: 'refs/heads/x', diff: ['docs/a.md'], ...OPEN_PR });
    expect(calls).toEqual([
      ['merge-base', 'origin/main', 'HEAD'],
      [
        '-c',
        'core.quotePath=false',
        'diff',
        '--name-only',
        '--no-renames',
        '-z',
        '0123456789abcdef',
        'HEAD',
      ],
    ]);
  });

  describe('a draft pull request defers the visual set', () => {
    it('defers, and diffs nothing, while the pull request is a draft', () => {
      const { r, output, calls } = run({
        ref: 'refs/pull/7/merge',
        event: 'pull_request',
        draft: 'true',
        diff: ['apps/web/app/page.tsx'],
      });
      expect(r.status, r.stdout + r.stderr).toBe(0);
      expect(output).toBe('gate=deferred\nvisual=false\nsecurity=false\n');
      expect(calls).toEqual([]);
    });

    it('opens the gate once the pull request is ready, and the path filter decides', () => {
      const ready = run({
        ref: 'refs/pull/7/merge',
        event: 'pull_request',
        draft: 'false',
        diff: ['apps/web/app/page.tsx'],
      });
      expect(ready.output).toBe('gate=open\nvisual=true\nsecurity=true\n');
      const docs = run({
        ref: 'refs/pull/7/merge',
        event: 'pull_request',
        draft: 'false',
        diff: ['docs/a.md'],
      });
      expect(docs.output).toBe('gate=open\nvisual=false\nsecurity=false\n');
    });

    it('does not defer main, even if a draft flag were present', () => {
      const { output } = run({ ref: 'refs/heads/main', event: 'push', draft: 'true' });
      expect(output).toBe('gate=open\nvisual=true\nsecurity=true\n');
    });
  });
});

// Every file reached through static imports, dynamic imports, require(), new URL(file, import.meta.url)
// and CSS @import, from: every non-test file under apps/web/app (the previews, the root layout, and
// the routes next start serves to security-browser and zap-baseline), the middleware and configs, the
// visual and security-browser specs, and the locked design screens. None may be on the skip list, or a
// change to it would skip the security jobs that would have caught it. Its screen, style, copy,
// fixture and snapshot inputs must also run the visual jobs. Not seen: a file read at run time other
// than through new URL('<literal>', import.meta.url); a whole `import type` (erased, so it cannot
// change what runs); and files Tailwind scans for class names by its `content` globs rather than by
// import (apps/web/app and apps/web/components, which changes.mjs keeps whole instead).
describe('the visual set waits for the fast checks', () => {
  const gated = [
    'visual-shard',
    'visual-once',
    'visual-production-build',
    'security-browser',
    'zap-baseline',
  ];

  it('fast-checks always runs and needs every required check except visual', () => {
    expect(job('fast-checks').if).toBe('${{ always() }}');
    expect(needs('fast-checks').slice().sort()).toEqual(
      // lint, typecheck and gitleaks run inside preflight; their required checks are thin gates
      // that repeat preflight's result, so fast-checks needs preflight in their place.
      ['build', 'migrations-append-only', 'osv-scanner', 'preflight', 'test', 'test-web'].sort(),
    );
  });

  it.each(gated)('%s needs fast-checks and still runs only when its flag is true', (name) => {
    expect(needs(name)).toContain('fast-checks');
    expect(needs(name)).toContain('changes');
    const flag = name === 'security-browser' || name === 'zap-baseline' ? 'security' : 'visual';
    expect(job(name).if).toBe(`needs.changes.outputs.${flag} == 'true'`);
    expect(job(name).if).not.toContain('always()');
  });

  it.each(['visual-performance', 'visual-production-checks'])(
    '%s still needs the production build, which waits for the fast checks',
    (name) => {
      expect(needs(name)).toContain('visual-production-build');
      expect(job(name).if).toBe("needs.changes.outputs.visual == 'true'");
    },
  );

  it('passes only when every fast check passed', () => {
    const step = (job('fast-checks').steps ?? [])[0];
    const names = ['PREFLIGHT', 'BUILD', 'TEST', 'TEST_WEB', 'OSV', 'MIGRATIONS'] as const;
    const runFast = (over: Partial<Record<(typeof names)[number], string>>) => {
      const env: NodeJS.ProcessEnv = {
        NODE_ENV: 'test',
        PATH: process.env.PATH ?? '/usr/bin:/bin',
      };
      for (const n of names) env[n] = over[n] ?? 'success';
      return spawnSync('bash', ['-c', step?.run ?? 'exit 99'], { env, encoding: 'utf8' });
    };
    expect(runFast({}).status).toBe(0);
    for (const n of names) {
      for (const bad of ['failure', 'cancelled', 'skipped']) {
        const r = runFast({ [n]: bad });
        expect(r.status, `${n}=${bad}\n${r.stdout}${r.stderr}`).toBe(1);
      }
    }
  });

  it('fails visual when the visual jobs were skipped and rendering can have changed', () => {
    const [step] = job('visual').steps ?? [];
    const r = spawnSync('bash', ['-c', step?.run ?? 'exit 99'], {
      env: {
        NODE_ENV: 'test',
        PATH: process.env.PATH ?? '/usr/bin:/bin',
        SHARDS: 'skipped',
        ONCE: 'skipped',
        PROD_BUILD: 'skipped',
        PERF: 'skipped',
        PROD_CHECKS: 'skipped',
        CHANGES: 'success',
        VISUAL: 'true',
        GATE: 'open',
      },
      encoding: 'utf8',
    });
    expect(r.status).toBe(1);
  });
});

describe('the import closure of what the gated jobs render and serve', () => {
  const WEB = join(REPO, 'apps/web');
  const CODE = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs|css)$/;
  const EXTENSIONS = ['', '.ts', '.tsx', '.mts', '.js', '.jsx', '.mjs', '.cjs', '.json', '.css'];

  function walkDir(dir: string): string[] {
    const out: string[] = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === '.next') continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) out.push(...walkDir(full));
      else out.push(full);
    }
    return out;
  }

  // Workspace packages by name, with their exports (or main) for `@crawlmouse/<pkg>[/sub]`.
  const packages = new Map<string, { dir: string; exports: Record<string, unknown> }>();
  for (const dir of [
    'apps/web',
    'inngest',
    'scripts',
    ...readdirSync(join(REPO, 'packages')).map((p) => `packages/${p}`),
  ]) {
    const manifest = join(REPO, dir, 'package.json');
    if (!existsSync(manifest)) continue;
    const pkg = JSON.parse(readFileSync(manifest, 'utf8')) as {
      name: string;
      exports?: unknown;
      main?: string;
    };
    const exports =
      typeof pkg.exports === 'string'
        ? { '.': pkg.exports }
        : ((pkg.exports as Record<string, unknown> | undefined) ??
          (pkg.main ? { '.': pkg.main } : {}));
    packages.set(pkg.name, { dir: join(REPO, dir), exports });
  }

  /** A bare specifier is external only when node resolves it: a builtin, or under node_modules. */
  function isInstalled(from: string, name: string): boolean {
    if (builtinModules.includes(name)) return true;
    // Next resolves these two to its own compiled copies, not to node_modules/<name>.
    const nextCompiled = join(WEB, 'node_modules/next/dist/compiled', name);
    if ((name === 'server-only' || name === 'client-only') && existsSync(nextCompiled)) return true;
    for (let dir = dirname(from); ; dir = dirname(dir)) {
      if (existsSync(join(dir, 'node_modules', name))) return true;
      if (dir === dirname(dir)) return false;
    }
  }

  function isDirectory(path: string): boolean {
    return existsSync(path) && statSync(path).isDirectory();
  }

  function exportTarget(value: unknown): string | undefined {
    if (typeof value === 'string') return value;
    if (value && typeof value === 'object') {
      const v = value as Record<string, unknown>;
      return exportTarget(v.import ?? v.default ?? v.types);
    }
    return undefined;
  }

  function resolveFile(base: string): string | undefined {
    const candidates = [base, base.replace(/\.(?:js|mjs|cjs)$/, '')];
    for (const c of candidates) {
      for (const ext of EXTENSIONS) {
        const f = c + ext;
        if (existsSync(f) && statSync(f).isFile()) return f;
      }
      for (const index of ['index.ts', 'index.tsx', 'index.js', 'index.mjs']) {
        const f = join(c, index);
        if (existsSync(f)) return f;
      }
    }
    return undefined;
  }

  /** Files for a specifier, [] for an installed package, undefined when unresolved. */
  function resolveSpecifier(from: string, spec: string): string[] | undefined {
    let target: string | undefined;
    if (spec.startsWith('.')) target = resolve(dirname(from), spec);
    else if (spec.startsWith('@/')) target = join(WEB, spec.slice(2));
    else {
      const parts = spec.split('/');
      const name = spec.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]!;
      const pkg = packages.get(name);
      if (!pkg) return isInstalled(from, name) ? [] : undefined;
      const sub = spec.slice(name.length);
      const exported = exportTarget(pkg.exports[sub === '' ? '.' : `.${sub}`]);
      if (!exported) return undefined;
      target = join(pkg.dir, exported);
    }
    const file = resolveFile(target);
    return file ? [file] : undefined;
  }

  const NEW_URL = /\bnew URL\(\s*['"]([^'"]+)['"]\s*,\s*import\.meta\.url\s*\)/g;
  const PATTERNS = [
    // import x from '...', import { a, type B } from '...'; a whole `import type` is erased.
    /\bimport\s+(?!type\s)[^'"`;]*?\bfrom\s*['"]([^'"]+)['"]/g,
    /\bimport\s*['"]([^'"]+)['"]/g,
    /\bexport\s+(?!type\s)(?:\*|\{)[^'"`;]*?\bfrom\s*['"]([^'"]+)['"]/g,
    /\bimport\(\s*['"]([^'"]+)['"]\s*\)/g,
    /\brequire\(\s*['"]([^'"]+)['"]\s*\)/g,
    NEW_URL,
    /@import\s+(?:url\()?\s*['"]([^'"]+)['"]/g,
  ];

  // Test files under apps/web/app are not served, so they are not roots (a test file an import reaches
  // still counts).
  const roots = [
    ...walkDir(join(WEB, 'app')).filter((f) => !/\.test\.tsx?$/.test(f)),
    ...['middleware.ts', 'next.config.mjs', 'postcss.config.mjs', 'tailwind.config.ts'].map((f) =>
      join(WEB, f),
    ),
    ...['instrumentation.ts', 'instrumentation-client.ts', 'sentry.server.config.ts'].map((f) =>
      join(WEB, f),
    ),
    ...walkDir(join(REPO, 'tests/visual')),
    ...walkDir(join(WEB, '__tests__/security/browser')),
    ...walkDir(join(REPO, 'docs/design/v2/screens')),
  ];

  const reached = new Set<string>();
  const unresolved: string[] = [];
  const queue = [...roots];
  while (queue.length > 0) {
    const file = queue.pop()!;
    if (reached.has(file)) continue;
    reached.add(file);
    // An installed package reached by a relative path is a leaf: not walked, not counted.
    if (!CODE.test(file) || file.split(sep).includes('node_modules')) continue;
    const text = readFileSync(file, 'utf8');
    for (const pattern of PATTERNS) {
      for (const match of text.matchAll(pattern)) {
        const spec = match[1]!;
        if (/^(?:https?:|data:|node:|#)/.test(spec)) continue;
        // A directory named through new URL(…, import.meta.url) is a working directory or a folder
        // read at run time, not an import; the one such folder the specs read is a root above.
        if (pattern === NEW_URL && isDirectory(resolve(dirname(file), spec))) continue;
        const files = resolveSpecifier(file, spec);
        if (files === undefined) unresolved.push(`${relative(REPO, file)} -> ${spec}`);
        else for (const f of files) if (!reached.has(f)) queue.push(f);
      }
    }
  }
  const inRepo = [...reached]
    .filter((f) => !f.split(sep).includes('node_modules'))
    .map((f) => relative(REPO, f).split(sep).join('/'));

  it('resolves every relative, aliased and workspace import it finds', () => {
    expect(unresolved).toEqual([]);
  });

  it('is not trivial: it reaches the engine, the types package and past apps/web/app', () => {
    expect(inRepo.length).toBeGreaterThan(1000);
    expect(inRepo.some((f) => f.startsWith('packages/engine/src/'))).toBe(true);
    expect(inRepo.some((f) => f.startsWith('packages/types/src/'))).toBe(true);
    expect(inRepo.some((f) => f.startsWith('apps/web/lib/'))).toBe(true);
    expect(inRepo.some((f) => f.startsWith('apps/web/components/'))).toBe(true);
  });

  it('contains no file on the skip list', () => {
    expect(inRepo.filter((f) => skippable(f))).toEqual([]);
  });

  // Found by name and place, apart from the VISUAL list, so a new input of these kinds that the
  // list misses fails here.
  it.each([
    ['screen', /^apps\/web\/(?:app\/|components\/|lib\/v2\/view\/|middleware\.ts$)/],
    [
      'style',
      /(?:\.s?css$|^apps\/web\/(?:styles\/|public\/|lib\/font-files\/|tailwind\.config\.ts$|postcss\.config\.mjs$|lib\/(?:brand|fonts|marketing-fonts)\.ts$))/,
    ],
    ['copy', /(?:^|\/|-)copy(?:[-./]|$)|^apps\/web\/lib\/v2\/words\.ts$/],
    ['fixture', /fixture|^apps\/web\/app\/\(v2-preview\)\//i],
    ['snapshot', /__snapshots__|^tests\/visual\/|^docs\/design\//],
    ['mail template', /^apps\/web\/lib\/v2\/mail\/(?:templates\/|layout\.ts$)/],
    ['blog', /^apps\/web\/lib\/blog\//],
    ['help', /^apps\/web\/lib\/v2\/help\//],
    ['map and motion', /^apps\/web\/lib\/v2\/(?:map-[^/]+|[^/]*motion)\.ts$/],
    ['theme and fonts', /^apps\/web\/lib\/(?:.*\/)?[^/]*(?:theme|fonts?)[^/]*\.ts$/],
  ])('runs the visual jobs for every %s input it reaches', (_kind, kind) => {
    const inputs = inRepo.filter((f) => kind.test(f));
    expect(inputs.length).toBeGreaterThan(0);
    expect(inputs.filter((f) => !runsVisual(f))).toEqual([]);
  });

  it('runs the visual jobs for every engine, types and timing file it reaches', () => {
    for (const pkg of ['engine', 'types', 'timing']) {
      const inputs = inRepo.filter((f) => f.startsWith(`packages/${pkg}/`));
      expect(inputs.length, pkg).toBeGreaterThan(0);
      expect(inputs.filter((f) => !runsVisual(f))).toEqual([]);
    }
  });
});

// migrations-append-only on main compares with the push's `before`; a dispatched or scheduled run on
// main has none, so it compares with the first parent.
describe('migrations-append-only, the commit it compares with', () => {
  const check = (job('migrations-append-only').steps ?? []).find(
    (s) => s.name === 'Migration files are only ever added',
  );

  it('reads the event through env', () => {
    expect(check?.env).toEqual({
      PUSH_BEFORE: '${{ github.event.before }}',
      REF: '${{ github.ref }}',
      EVENT: '${{ github.event_name }}',
    });
  });

  function base(env: { REF: string; EVENT: string; PUSH_BEFORE: string }) {
    const dir = mkdtempSync(join(tmpdir(), 'ci-mig-'));
    const log = join(dir, 'git.log');
    writeFileSync(
      join(dir, 'git'),
      [
        '#!/usr/bin/env bash',
        `{ printf '%s\\037' "$@"; printf '\\n'; } >> '${log}'`,
        'case "$1" in',
        '  merge-base) echo mergebase ;;',
        '  rev-parse) echo parent ;;',
        '  cat-file) exit 0 ;;',
        '  diff) exit 0 ;;',
        'esac',
        '',
      ].join('\n'),
    );
    chmodSync(join(dir, 'git'), 0o755);
    const r = spawnSync('bash', ['-e', '-c', check?.run ?? 'exit 99'], {
      env: { NODE_ENV: 'test', PATH: `${dir}:/usr/bin:/bin`, ...env },
      encoding: 'utf8',
    });
    const diff = readFileSync(log, 'utf8')
      .split('\n')
      .map((l) => l.split('\x1f'))
      .find((a) => a[0] === 'diff');
    return { r, against: diff?.[3] };
  }

  it.each([
    [{ REF: 'refs/heads/main', EVENT: 'push', PUSH_BEFORE: 'before' }, 'before'],
    [{ REF: 'refs/heads/main', EVENT: 'schedule', PUSH_BEFORE: '' }, 'parent'],
    [{ REF: 'refs/heads/main', EVENT: 'workflow_dispatch', PUSH_BEFORE: '' }, 'parent'],
    [{ REF: 'refs/heads/x', EVENT: 'push', PUSH_BEFORE: 'before' }, 'mergebase'],
    [{ REF: 'refs/heads/x', EVENT: 'workflow_dispatch', PUSH_BEFORE: '' }, 'mergebase'],
  ])('%j compares with %s', (env, want) => {
    const { r, against } = base(env);
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(against).toBe(want);
  });
});

// The ruleset protect-main requires these checks by name; docs/ops/ci-timing.md lists them, and
// __tests__/docs-required-checks.test.ts holds that list to its shape. Each must be reported by
// exactly one job of ci.yml (a matrix job once per value), or a rename would leave a requirement no
// job can meet.
describe('the required checks', () => {
  const REQUIRED = requiredChecks().map((r) => r.check);

  it('the list is not empty', () => {
    expect(REQUIRED.length).toBeGreaterThan(0);
  });

  /**
   * The check names a job reports: its name, or its id, once per matrix value it names. A name of
   * the form `${{ cond && 'a' || 'b' }}` (the `visual` job's) is read as 'b', the name it reports
   * when the condition is false: for `visual`, an open gate.
   */
  function checkNames(id: string, j: Job & { name?: string; strategy?: unknown }): string[] {
    const conditional = /^\$\{\{ .+ && '[^']+' \|\| '([^']+)' \}\}$/.exec(j.name ?? '');
    const name = conditional ? conditional[1]! : (j.name ?? id);
    const matrix = (j.strategy as { matrix?: Record<string, unknown[]> } | undefined)?.matrix;
    if (!matrix) return [name];
    return Object.entries(matrix).reduce<string[]>(
      (names, [key, values]) =>
        names.flatMap((n) => values.map((v) => n.replaceAll(`\${{ matrix.${key} }}`, String(v)))),
      [name],
    );
  }

  const names = Object.entries(ci.jobs).flatMap(([id, j]) => checkNames(id, j));

  it.each(REQUIRED)('%s is reported by exactly one job', (check) => {
    expect(names.filter((n) => n === check)).toHaveLength(1);
  });
});

// The journey suite's pure specs run once per push, on the scripts leg of the per-package matrix: they
// are the only CI check of the production-write guard (tests/journeys/lib/target.ts).
describe('the journey guard', () => {
  const steps = (job('test').steps ?? []) as {
    name?: string;
    if?: string;
    env?: Record<string, string>;
    run?: string;
  }[];
  const guard = steps.find((s) => s.name === 'journey guard');

  it('runs the guard and consistency specs, with a placeholder base URL, on the scripts leg', () => {
    expect(guard?.if).toBe("matrix.package == 'scripts'");
    expect(guard?.env).toEqual({ JOURNEY_BASE_URL: 'https://journeys.invalid' });
    expect(guard?.run).toBe(
      'pnpm --filter @crawlmouse/web exec playwright test -c ../../tests/journeys/playwright.config.ts --project=desktop guard.spec.ts consistency.spec.ts',
    );
  });

  it("runs after the package tests (and, by GitHub's default, only when they pass)", () => {
    const at = steps.findIndex((s) => s.name === 'journey guard');
    expect(at).toBeGreaterThan(
      steps.findIndex((s) => s.run === 'pnpm --filter @crawlmouse/${{ matrix.package }} test'),
    );
  });
});

// test (web) runs in three shards; one job named `test (web)` reports their verdict, so the
// required check keeps its name. On 2026-11-11 the single job took 13.5 min (run 43056751031) and
// was cancelled at its 15-minute limit (run 43073710281).
describe('test (web), sharded', () => {
  const shard = job('test-web-shard') as Job & {
    name?: string;
    strategy?: { 'fail-fast'?: boolean; matrix?: { shard?: number[] } };
    'timeout-minutes'?: number;
  };
  const aggregate = job('test-web') as Job & { name?: string; permissions?: unknown };

  it('leaves web out of the per-package matrix', () => {
    const matrix = (job('test') as { strategy?: { matrix?: { package?: string[] } } }).strategy
      ?.matrix?.package;
    expect(matrix).toEqual(['engine', 'inngest', 'types', 'scripts', 'worker', 'timing']);
  });

  it('runs vitest in three shards, each within 25 minutes, none cancelling the others', () => {
    expect(shard.name).toBe('test (web, shard ${{ matrix.shard }}/3)');
    expect(shard.strategy).toEqual({ 'fail-fast': false, matrix: { shard: [1, 2, 3] } });
    expect(shard['timeout-minutes']).toBe(25);
    const run = (shard.steps ?? [])
      .filter((s) => s.name !== 'Clear the failed checkout')
      .map((s) => s.run)
      .filter(Boolean);
    expect(run).toEqual([
      'pnpm --filter @crawlmouse/web exec vitest run --shard=${{ matrix.shard }}/3',
    ]);
  });

  it('reports the verdict as test (web), always, reading only the shards', () => {
    expect(aggregate.name).toBe('test (web)');
    expect(needs('test-web')).toEqual(['test-web-shard']);
    expect(aggregate.if).toBe('${{ always() }}');
    expect(aggregate.permissions).toEqual({});
    expect(aggregate.steps?.[0]?.env).toEqual({ SHARDS: '${{ needs.test-web-shard.result }}' });
  });

  it.each([
    ['success', 0],
    ['failure', 1],
    ['cancelled', 1],
    ['skipped', 1],
    ['', 1],
  ])('passes only when every shard passed: shards=%j', (SHARDS, want) => {
    const r = spawnSync('bash', ['-c', aggregate.steps?.[0]?.run ?? 'exit 99'], {
      env: { NODE_ENV: 'test', PATH: process.env.PATH ?? '/usr/bin:/bin', SHARDS },
      encoding: 'utf8',
    });
    expect(r.status, r.stdout + r.stderr).toBe(want);
    if (want !== 0) expect(r.stdout).toMatch(/^::error::/m);
  });
});

describe('the build’s memory budget (CTO 094)', () => {
  const step = (job('build').steps ?? []).find((s) => s.name === 'next build (apps/web)');

  it('runs next build through build-peak.sh, which fails above the budget', () => {
    expect(step, 'the next build step').toBeDefined();
    expect(String(step!.run)).toMatch(/build-peak\.sh pnpm build\s*$/m);
  });

  // 7000 since 2026-12-30 (owner's ruling): main measured 6421–6463, sprint trains 6523–6591. Vercel's standard build machine has 8 GB and its build does not run the type check, lint or preview screens.
  it('sets the budget at 7,000 MB', () => {
    expect((step!.env as Record<string, unknown>).BUILD_PEAK_BUDGET_MB).toBe(7000);
  });
});
