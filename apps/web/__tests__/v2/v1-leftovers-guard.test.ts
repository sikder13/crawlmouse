/**
 * The v1-leftovers and v2-rule guard (issue #423, Phase 0): a ratchet over the source.
 *
 * It scans the non-test source under apps/web/app, components, lib, styles, tailwind.config.ts and
 * inngest/ for each rule in `_lib/rule-guard.ts`, and compares the hits per rule and file with
 * `docs/design/v2/rule-allowlist.json`. It fails on:
 * - a file/rule pair the list does not hold (a new offender);
 * - more hits in a file than its entry's maxCount;
 * - an entry whose maxCount is above the count on disk (tighten it), or that has no hits left;
 * - an entry naming a file that no longer exists.
 * So the list can shrink and cannot grow. It prints a summary table (rule, files, hits).
 *
 * After removing offenders, rewrite the list with
 * `pnpm --filter @crawlmouse/web exec tsx __tests__/v2/_lib/write-rule-allowlist.ts`.
 *
 * What it cannot see: a rule break spelled in a way its patterns do not read (a class built from
 * pieces at run time, a colour in a token name), and banned copy or an arrow split across lines.
 * `banned-copy` and `arrow-link` skip lines that hold only a comment; `arrow-link` reads only lines
 * that carry a link (an anchor, a Link, an href, or "link").
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  REPO_ROOT,
  RULE_IDS,
  compare,
  isScannedSource,
  readAllowlist,
  scanText,
  scanTree,
  scannedFiles,
  summaryTable,
  type Allowlist,
  type RuleId,
} from './_lib/rule-guard';

const exists = (file: string) => existsSync(join(REPO_ROOT, file));

const rulesIn = (file: string, line: string): RuleId[] => [
  ...new Set(scanText(file, line).map((h) => h.rule)),
];

describe('the v1-leftovers guard: each rule reads what it names, and not its near misses', () => {
  const CSS = 'apps/web/components/v2/X.module.css';
  const TSX = 'apps/web/components/v2/X.tsx';

  it.each([
    ['v1-face', TSX, "import { Fraunces } from 'next/font/google';"],
    ['v1-face', CSS, 'font-family: var(--font-geist-mono);'],
    ['v1-face', TSX, "fontFamily: 'GEIST'"],
    ['v1-hex', CSS, 'color: #FDFAF5;'],
    ['v1-hex', TSX, "const ink = '#1a1a18';"],
    ['v1-hex', TSX, '<div className="hover:bg-peach text-ink/70" />'],
    ['v1-hex', TSX, '<h1 className="font-display">'],
    ['weight-700', CSS, 'font-weight: 700;'],
    ['weight-700', CSS, 'font-weight:bold'],
    ['weight-700', TSX, 'style={{ fontWeight: 800 }}'],
    ['weight-700', TSX, '<text fontWeight="900">'],
    ['weight-700', TSX, '<b className="md:font-extrabold">'],
    ['weight-700', TSX, '<b className="font-black">'],
    ['uppercase', CSS, 'text-transform: uppercase;'],
    ['uppercase', TSX, '<span className="text-xs uppercase">'],
    ['uppercase', TSX, "style={{ textTransform: 'uppercase' }}"],
    ['gradient', CSS, 'background: linear-gradient(90deg, red, blue);'],
    ['gradient', CSS, 'background: radial-gradient(circle, red, blue);'],
    ['gradient', CSS, 'background: conic-gradient(red, blue);'],
    ['glass', CSS, 'backdrop-filter: blur(8px);'],
    ['glass', TSX, "style={{ backdropFilter: 'blur(4px)' }}"],
    ['infinite', CSS, 'animation: spin 1s linear infinite;'],
    ['infinite', CSS, 'animation-iteration-count: infinite;'],
    ['infinite', TSX, "style={{ animationIterationCount: 'infinite' }}"],
    ['banned-copy', TSX, '<Button>Get started</Button>'],
    ['banned-copy', TSX, "label: 'Learn more about plans'"],
    ['banned-copy', TSX, "title: 'Unlock every fix'"],
    ['banned-copy', TSX, "'Supercharge your SEO'"],
    ['arrow-link', TSX, '<a href="/blog">Read the guide →</a>'],
    ['arrow-link', TSX, '<Link href="/x">Read more</Link>'],
    ['arrow-link', TSX, '<a href="/x">Next &rarr;</a>'],
    ['raw-hex-v2', CSS, 'border-color: #e3e8ef;'],
    ['raw-hex-v2', 'apps/web/components/v2/screens/home/Home.module.css', 'color: #F0602A80;'],
  ] as const)('%s reads %s: %s', (rule, file, line) => {
    expect(rulesIn(file, line)).toContain(rule);
  });

  it.each([
    ['v1-face', TSX, "const gist = 'IBM Plex Sans';"],
    ['v1-hex', CSS, 'color: #fdfaf6;'],
    ['v1-hex', TSX, '<p className="text-ink-2 bg-oatmeal" />'],
    ['weight-700', CSS, 'font-weight: 600;'],
    ['weight-700', CSS, 'font-weight: 7000;'],
    ['weight-700', TSX, '<b className="font-semibold">'],
    ['uppercase', TSX, 'const s = name.toUpperCase();'],
    ['uppercase', TSX, "const k = 'not-uppercase-yet';"],
    ['gradient', CSS, '/* no gradient here */'],
    ['glass', CSS, 'filter: blur(2px);'],
    ['infinite', CSS, 'animation: fade 200ms ease-out;'],
    ['infinite', TSX, 'const n = Number.POSITIVE_INFINITY;'],
    ['banned-copy', TSX, '// Learn more in the spec'],
    ['banned-copy', TSX, 'unlockFix(id);'],
    ['banned-copy', TSX, 'const unlocked = true;'],
    ['arrow-link', TSX, '// a → b, see the link above'],
    ['arrow-link', TSX, '<p>Step 1 → Step 2</p>'],
    ['raw-hex-v2', 'apps/web/styles/v2/tokens.css', '--v2-bg: #f2f5fa;'],
    ['raw-hex-v2', 'apps/web/components/v2/Button.tsx', "const c = '#f2f5fa';"],
    ['raw-hex-v2', CSS, 'color: var(--v2-fg);'],
  ] as const)('%s does not read %s: %s', (rule, file, line) => {
    expect(rulesIn(file, line)).not.toContain(rule);
  });

  it('reports each hit as file:line, and counts every hit on the line', () => {
    const hits = scanText(
      CSS,
      'a {}\nb { background: linear-gradient(red, blue), radial-gradient(red, blue); }',
    );
    expect(hits).toMatchObject([{ rule: 'gradient', file: CSS, line: 2, count: 2 }]);
  });
});

describe('the v1-leftovers guard: what it scans', () => {
  it('reads source and leaves out tests, test data and docs', () => {
    for (const f of [
      'apps/web/app/layout.tsx',
      'apps/web/components/v2/Table.module.css',
      'apps/web/tailwind.config.ts',
      'inngest/functions/x.ts',
    ])
      expect(isScannedSource(f), f).toBe(true);
    for (const f of [
      'apps/web/components/v2/Button.test.tsx',
      'apps/web/lib/x.spec.ts',
      'apps/web/__tests__/v2/x.ts',
      'apps/web/lib/v2/fixtures/bad-site.json',
      'apps/web/lib/v2/fixtures/x.ts',
      'apps/web/lib/v2/agency/test-support/x.ts',
      'apps/web/app/docs/x.tsx',
      'apps/web/public/x.svg',
    ])
      expect(isScannedSource(f), f).toBe(false);
  });

  it('finds the roots it names, and the root layout and the Tailwind theme among them', () => {
    const files = scannedFiles();
    expect(files.length).toBeGreaterThan(500);
    for (const f of [
      'apps/web/app/layout.tsx',
      'apps/web/tailwind.config.ts',
      'apps/web/styles/v2/tokens.css',
      'apps/web/lib/brand.ts',
    ])
      expect(files, f).toContain(f);
    expect(files.some((f) => f.startsWith('inngest/'))).toBe(true);
    expect(files.filter((f) => !isScannedSource(f))).toEqual([]);
  });
});

describe('the v1-leftovers guard: the ratchet', () => {
  const hits = scanTree();
  const list = readAllowlist();

  it('prints the summary (rule, files, hits)', () => {
    const table = summaryTable(hits);
    console.log(`v1-leftovers guard, on disk now:\n${table}`);
    for (const rule of RULE_IDS) expect(table).toContain(`| ${rule} |`);
  });

  it('the tree on disk matches the allow-list: no new offender, no extra hit, no stale entry', () => {
    expect(compare(hits, list, exists)).toEqual([]);
  });

  // Issue #426: the owner decided (15 December) to remove the Product page's chapter numbering, so
  // the note that recorded it as pending is gone; product-screen.test.tsx holds that none renders.
  it('no longer records the Product page numbering as pending: it was removed', () => {
    expect(list.notes.find((n) => n.file === 'apps/web/lib/v2/copy/product.ts')).toBeUndefined();
    const copy = readFileSync(join(REPO_ROOT, 'apps/web/lib/v2/copy/product.ts'), 'utf8');
    expect(copy).not.toMatch(/\bn:\s*'0\d'/);
  });

  describe('fails where it should (each case is the real list, changed one way)', () => {
    const base: Allowlist = list;
    const first = base.entries[0]!;

    it('a new file/rule pair', () => {
      const extra = scanText('apps/web/components/v2/New.module.css', 'b { font-weight: 700; }');
      const problems = compare([...hits, ...extra], base, () => true);
      expect(problems).toHaveLength(1);
      expect(problems[0]).toMatch(
        /^new offender: weight-700 in apps\/web\/components\/v2\/New\.module\.css/,
      );
      expect(problems[0]).toContain('apps/web/components/v2/New.module.css:1');
    });

    it('one more hit in a listed file', () => {
      const extra = scanText(first.file, lineFor(first.rule));
      const problems = compare(
        [...hits, ...extra.filter((h) => h.rule === first.rule)],
        base,
        exists,
      );
      expect(problems).toHaveLength(1);
      expect(problems[0]).toMatch(/^more hits than allowed/);
    });

    it('a maxCount above the count on disk', () => {
      const loose = {
        ...base,
        entries: base.entries.map((e, i) => (i === 0 ? { ...e, maxCount: e.maxCount + 1 } : e)),
      };
      expect(compare(hits, loose, exists)).toEqual([
        `stale entry: ${first.rule} ${first.file} has ${first.maxCount} hit(s) on disk, maxCount ${first.maxCount + 1}; tighten it to ${first.maxCount}`,
      ]);
    });

    it('an entry whose file is gone', () => {
      const gone = {
        ...base,
        entries: [
          ...base.entries,
          {
            rule: 'gradient' as const,
            file: 'apps/web/components/v2/Gone.module.css',
            maxCount: 1,
          },
        ],
      };
      expect(compare(hits, gone, exists)).toEqual([
        'stale entry: gradient apps/web/components/v2/Gone.module.css names a file that no longer exists; remove it',
      ]);
    });

    it('an entry listed twice, or with an unknown rule', () => {
      const twice = { ...base, entries: [...base.entries, first] };
      expect(compare(hits, twice, exists)).toContain(
        `allow-list: ${first.rule} ${first.file} is listed twice`,
      );
      const unknown = { ...base, entries: [...base.entries, { ...first, rule: 'nope' as RuleId }] };
      expect(
        compare(hits, unknown, exists).some((p) => p.startsWith('allow-list: unknown rule "nope"')),
      ).toBe(true);
    });
  });
});

/** A line that hits `rule` once, in a file the rule reads. */
function lineFor(rule: RuleId): string {
  const LINES: Record<RuleId, string> = {
    'v1-face': "const f = 'Fraunces';",
    'v1-hex': 'color: #fdfaf5;',
    'weight-700': 'font-weight: 700;',
    uppercase: 'text-transform: uppercase;',
    gradient: 'background: linear-gradient(red, blue);',
    glass: 'backdrop-filter: blur(2px);',
    infinite: 'animation: spin 1s linear infinite;',
    'banned-copy': "const t = 'Get started';",
    'arrow-link': '<a href="/x">Next →</a>',
    'raw-hex-v2': 'color: #123456;',
  };
  return LINES[rule];
}
