/**
 * The v1-leftovers and v2-rule guard's scanner (issue #423, Phase 0). It reads source text, line by
 * line, and reports each hit of each rule as `file:line`. It changes nothing.
 *
 * The rules are the v1 markers and the v2 rule breaks a later phase removes. Today's hits are
 * recorded in `docs/design/v2/rule-allowlist.json`; `v1-leftovers-guard.test.ts` compares the two.
 *
 * Paths are relative to the repository root, with `/` separators.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { WEB_ROOT } from './tokens-css';

export const REPO_ROOT = join(WEB_ROOT, '..', '..');
export const ALLOWLIST_PATH = join(REPO_ROOT, 'docs', 'design', 'v2', 'rule-allowlist.json');

/** What the guard scans, relative to the repository root. */
export const SCAN_ROOTS = [
  'apps/web/app',
  'apps/web/components',
  'apps/web/lib',
  'apps/web/styles',
  'apps/web/tailwind.config.ts',
  'inngest',
] as const;

const SOURCE = /\.(?:[cm]?[jt]sx?|css)$/;
const TEST_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$/;
/** Folders that hold tests, test data or docs, and build output: not scanned. */
const SKIPPED_DIRS = new Set([
  '__tests__',
  '__fixtures__',
  'fixtures',
  'test-support',
  'docs',
  'node_modules',
  '.next',
]);

export type RuleId =
  | 'v1-face'
  | 'v1-hex'
  | 'weight-700'
  | 'uppercase'
  | 'gradient'
  | 'glass'
  | 'infinite'
  | 'banned-copy'
  | 'arrow-link'
  | 'raw-hex-v2';

export interface Rule {
  id: RuleId;
  /** What the rule finds, for the summary and the failure message. */
  what: string;
  /** Each pattern is global; a line's hits for the rule are the sum of its patterns' matches. */
  patterns: RegExp[];
  /** Which files the rule reads; every scanned file when absent. */
  applies?: (file: string) => boolean;
  /** Which lines the rule reads; every line when absent. */
  line?: (text: string) => boolean;
}

/** A line that holds only a comment: `//`, `/*`, `*` or a JSX comment. */
const commentOnly = (text: string) => /^\s*(?:\/\/|\/\*|\*|\{\s*\/\*)/.test(text);

/** A line that can carry a link: an anchor, a Link, an href, or a name or key with "link" in it. */
const linkLine = (text: string) => /<a[\s>]|<Link\b|href|link/i.test(text);

export const RULES: readonly Rule[] = [
  {
    id: 'v1-face',
    what: 'Fraunces or Geist, case-insensitive',
    patterns: [/fraunces|geist/gi],
  },
  {
    id: 'v1-hex',
    what: 'a v1 palette hex, or a v1 Tailwind class',
    patterns: [
      /#(?:fdfaf5|e8e2d4|1a1a18|5c5a52|d8603a|c84e1e|7a9b7e|f0ebe0)(?![0-9a-z])/gi,
      /(?<![\w-])(?:bg-cream|bg-oat|border-oat|text-ink|font-display|rounded-card|text-peach|bg-peach)(?![\w-])/g,
    ],
  },
  {
    id: 'weight-700',
    what: 'font-weight 700, 800, 900 or bold (CSS or inline style), font-bold, font-extrabold, font-black',
    patterns: [
      /font-weight\s*:\s*(?:700|800|900|bold)(?![\w-])/gi,
      /fontWeight\s*[:=]\s*[{'"]?\s*['"]?(?:700|800|900|bold)(?![\w-])/g,
      /(?<![\w-])font-(?:bold|extrabold|black)(?![\w-])/g,
    ],
  },
  {
    id: 'uppercase',
    what: 'text-transform: uppercase, or the class uppercase',
    patterns: [/(?<![\w-])uppercase(?![\w-])/g],
  },
  {
    id: 'gradient',
    what: 'linear-, radial- or conic-gradient',
    patterns: [/(?:linear|radial|conic)-gradient\(/gi],
  },
  {
    id: 'glass',
    what: 'backdrop-filter',
    patterns: [/backdrop-filter|backdropFilter/g],
  },
  {
    id: 'infinite',
    what: 'infinite in an animation shorthand or animation-iteration-count',
    patterns: [/\banimation(?:-iteration-count|IterationCount)?\s*:[^;{}\n]*\binfinite\b/gi],
  },
  {
    id: 'banned-copy',
    what: 'Unlock, Supercharge, Get started or Learn more, outside comments and identifiers',
    patterns: [/(?<![\w.$])(?:unlock|supercharge|get started|learn more)(?![\w$(])/gi],
    line: (text) => !commentOnly(text),
  },
  {
    id: 'arrow-link',
    what: 'an arrow or "Read more" on a line that carries a link, outside comments',
    patterns: [/[→↗➔➜⟶»]|&rarr;|&raquo;|\bread more\b/gi],
    line: (text) => !commentOnly(text) && linkLine(text),
  },
  {
    id: 'raw-hex-v2',
    what: 'a raw hex colour in components/v2/**/*.css other than tokens.css',
    patterns: [/#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?![\w-])/gi],
    applies: (file) =>
      file.startsWith('apps/web/components/v2/') &&
      file.endsWith('.css') &&
      !file.endsWith('/tokens.css'),
  },
];

export const RULE_IDS: readonly RuleId[] = RULES.map((r) => r.id);

function walk(abs: string, out: string[]): string[] {
  if (!existsSync(abs)) return out;
  if (statSync(abs).isFile()) {
    out.push(abs);
    return out;
  }
  for (const entry of readdirSync(abs)) {
    const full = join(abs, entry);
    if (statSync(full).isDirectory()) {
      if (!SKIPPED_DIRS.has(entry)) walk(full, out);
    } else out.push(full);
  }
  return out;
}

const toRepoPath = (abs: string) => relative(REPO_ROOT, abs).split(sep).join('/');

/** Whether a repository path is source the guard reads (not a test, test data or docs). */
export function isScannedSource(file: string): boolean {
  const segments = file.split('/');
  const name = segments.at(-1) ?? '';
  return (
    SOURCE.test(name) &&
    !TEST_FILE.test(name) &&
    !segments.slice(0, -1).some((s) => SKIPPED_DIRS.has(s))
  );
}

/** Every file the guard reads, as repository paths, sorted. */
export function scannedFiles(): string[] {
  return SCAN_ROOTS.flatMap((root) => walk(join(REPO_ROOT, root), []))
    .map(toRepoPath)
    .filter(isScannedSource)
    .sort();
}

export interface Hit {
  rule: RuleId;
  file: string;
  line: number;
  text: string;
  count: number;
}

/** The rule hits in one file's text. */
export function scanText(file: string, source: string): Hit[] {
  const hits: Hit[] = [];
  const lines = source.split('\n');
  for (const rule of RULES) {
    if (rule.applies && !rule.applies(file)) continue;
    lines.forEach((text, i) => {
      if (rule.line && !rule.line(text)) return;
      const count = rule.patterns.reduce((n, p) => n + (text.match(p)?.length ?? 0), 0);
      if (count > 0) hits.push({ rule: rule.id, file, line: i + 1, text: text.trim(), count });
    });
  }
  return hits;
}

/** Every hit in the scanned tree. */
export function scanTree(files: readonly string[] = scannedFiles()): Hit[] {
  return files.flatMap((f) => scanText(f, readFileSync(join(REPO_ROOT, f), 'utf8')));
}

export interface AllowEntry {
  rule: RuleId;
  file: string;
  maxCount: number;
  /** Set where the issue names the hit as an approved exception, not one to fix. */
  approved?: string;
}

export interface Allowlist {
  description: string;
  notes: { file: string; what: string; status: string }[];
  entries: AllowEntry[];
}

export const keyOf = (rule: string, file: string) => `${rule}\u0000${file}`;

/** Hits summed per rule and file. */
export function countsOf(
  hits: readonly Hit[],
): Map<string, { rule: RuleId; file: string; count: number }> {
  const out = new Map<string, { rule: RuleId; file: string; count: number }>();
  for (const h of hits) {
    const k = keyOf(h.rule, h.file);
    const cur = out.get(k) ?? { rule: h.rule, file: h.file, count: 0 };
    cur.count += h.count;
    out.set(k, cur);
  }
  return out;
}

/**
 * What is wrong between the hits on disk and the allow-list, one line each. Empty when they agree:
 * each file/rule pair on disk is listed with a maxCount equal to its count, and each entry names a
 * file that exists and a pair that still has hits.
 */
export function compare(
  hits: readonly Hit[],
  list: Allowlist,
  fileExists: (file: string) => boolean,
): string[] {
  const problems: string[] = [];
  const counts = countsOf(hits);
  const entries = new Map<string, AllowEntry>();
  for (const e of list.entries) {
    const k = keyOf(e.rule, e.file);
    if (!RULE_IDS.includes(e.rule))
      problems.push(`allow-list: unknown rule "${e.rule}" for ${e.file}`);
    if (entries.has(k)) problems.push(`allow-list: ${e.rule} ${e.file} is listed twice`);
    if (!Number.isInteger(e.maxCount) || e.maxCount < 1)
      problems.push(
        `allow-list: ${e.rule} ${e.file} has maxCount ${e.maxCount}; it must be 1 or more`,
      );
    entries.set(k, e);
  }
  for (const [k, c] of counts) {
    const e = entries.get(k);
    const where = hits
      .filter((h) => h.rule === c.rule && h.file === c.file)
      .map((h) => `    ${h.file}:${h.line}  ${h.text.slice(0, 120)}`)
      .join('\n');
    if (!e) {
      problems.push(`new offender: ${c.rule} in ${c.file}, ${c.count} hit(s)\n${where}`);
    } else if (c.count > e.maxCount) {
      problems.push(
        `more hits than allowed: ${c.rule} in ${c.file}, ${c.count} on disk, maxCount ${e.maxCount}\n${where}`,
      );
    }
  }
  for (const [k, e] of entries) {
    if (!fileExists(e.file)) {
      problems.push(
        `stale entry: ${e.rule} ${e.file} names a file that no longer exists; remove it`,
      );
      continue;
    }
    const onDisk = counts.get(k)?.count ?? 0;
    if (onDisk < e.maxCount) {
      problems.push(
        onDisk === 0
          ? `stale entry: ${e.rule} ${e.file} has no hits left; remove it`
          : `stale entry: ${e.rule} ${e.file} has ${onDisk} hit(s) on disk, maxCount ${e.maxCount}; tighten it to ${onDisk}`,
      );
    }
  }
  return problems;
}

/** One row per rule: how many files and hits it has on disk. */
export function summary(hits: readonly Hit[]): { rule: RuleId; files: number; hits: number }[] {
  return RULE_IDS.map((rule) => {
    const mine = hits.filter((h) => h.rule === rule);
    return {
      rule,
      files: new Set(mine.map((h) => h.file)).size,
      hits: mine.reduce((n, h) => n + h.count, 0),
    };
  });
}

export function summaryTable(hits: readonly Hit[]): string {
  const rows = summary(hits);
  const total = {
    files: new Set(hits.map((h) => h.file)).size,
    hits: rows.reduce((n, r) => n + r.hits, 0),
  };
  return [
    '| rule | files | hits |',
    '| --- | ---: | ---: |',
    ...rows.map((r) => `| ${r.rule} | ${r.files} | ${r.hits} |`),
    `| total | ${total.files} | ${total.hits} |`,
  ].join('\n');
}

/**
 * The exceptions the issue names as approved, not to fix: the reason recorded on a matching entry.
 * Null for any other entry.
 */
export function approvedReason(rule: RuleId, file: string, source: string): string | null {
  if (/^apps\/web\/components\/v2\/screens\/(?:home|pricing|product)\//.test(file))
    return 'Marketing page (Home, Pricing, Product): approved wider motion and decoration story.';
  if (file.startsWith('apps/web/lib/v2/mail/'))
    return 'Email template: inline colours and type are required by mail clients.';
  if (file === 'apps/web/components/v2/PageShell.module.css' && rule === 'glass')
    return 'Marketing header glass: approved.';
  if (file === 'apps/web/components/v2/Table.module.css' && rule === 'gradient')
    return 'Table scroll-edge shade: approved.';
  if (/^apps\/web\/components\/v2\/map\/RunMap/.test(file)) return 'Running map glow: approved.';
  if (rule === 'infinite' && /spin/i.test(source))
    return 'The file names a spinner: recorded as the approved busy-state spinner exception.';
  return null;
}

/** The allow-list the tree on disk gives, keeping `notes` and `description` from `previous`. */
export function generate(
  previous: Allowlist,
  files: readonly string[] = scannedFiles(),
): Allowlist {
  const hits = scanTree(files);
  const entries = [...countsOf(hits).values()]
    .sort((a, b) => a.rule.localeCompare(b.rule) || a.file.localeCompare(b.file))
    .map(({ rule, file, count }) => {
      const reason = approvedReason(rule, file, readFileSync(join(REPO_ROOT, file), 'utf8'));
      return { rule, file, maxCount: count, ...(reason ? { approved: reason } : {}) };
    });
  return { description: previous.description, notes: previous.notes, entries };
}

export const readAllowlist = (): Allowlist =>
  JSON.parse(readFileSync(ALLOWLIST_PATH, 'utf8')) as Allowlist;
