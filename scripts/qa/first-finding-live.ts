/**
 * S-09: the live check of the eight first-finding cases against public sites. NOT part of CI: it
 * fetches real pages, so its answer depends on the sites as they are today. The CI cases are
 * `packages/engine/src/v2/qa-regression/first-finding-cases.test.ts` and
 * `apps/web/__tests__/qa-regression/first-finding-cases.test.ts`, read from `fixtures/qa-regression/`.
 *
 * Each case applies the engine rule its CI case pins to what the site serves now, and prints one row:
 * PASS, FAIL, or SKIP when the case has no site or the site does not show the shape. The sites are in
 * `fixtures/qa-regression/live-sites.json`; `--caseN=<url>` overrides one. Exit status 1 when a row
 * is FAIL or SKIP; `--allow-skip` lets SKIP rows through (see `exitStatus`).
 *
 *   pnpm --filter @crawlmouse/scripts qa:live-cases
 *   pnpm --filter @crawlmouse/scripts qa:live-cases -- --case1=https://example.com/pricing
 *   pnpm --filter @crawlmouse/scripts qa:live-cases -- --allow-skip
 *
 * Every request goes through `safeFetch`, the engine's SSRF-guarded fetch.
 */
import { pathToFileURL } from 'node:url';
import liveSites from '../../fixtures/qa-regression/live-sites.json' with { type: 'json' };
import { extractPage, runAudit, safeFetch } from '@crawlmouse/engine';
import { jsContentVerdict } from '../../packages/engine/src/analysis/js-content-verdict.js';
import { isQueryVariant } from '../../packages/engine/src/v2/detectors/canonical-mismatch.js';
import { isValidHreflang } from '../../packages/engine/src/v2/detectors/hreflang-gaps.js';

export type Outcome = 'PASS' | 'FAIL' | 'SKIP';
interface Row {
  n: number;
  name: string;
  url: string | null;
  outcome: Outcome;
  detail: string;
}

const NAMES: Record<number, string> = {
  1: 'annual price selector is preserved',
  2: 'added translations are tolerated',
  3: 'store variants are distinguished',
  4: 'a real blog issue ranks first',
  5: 'a healthy SaaS site is accepted with zero fixes',
  6: 'a tiny sample is explained',
  7: 'missing app content is identified',
  8: 'partial coverage is labelled',
};

/** How many variant or alternate pages a case fetches at most. */
const MAX_FOLLOW = 6;
const PAGE_CAP = 50;
const AUDIT = { perHostConcurrency: 2, staggerMs: 250, pageTimeoutMs: 10_000 } as const;

export const CASES = [1, 2, 3, 4, 5, 6, 7, 8] as const;
/** Lets a run with SKIP rows exit 0. Without it, a skipped case fails the run. */
export const ALLOW_SKIP = '--allow-skip';

const SITES: { sites: Record<string, string | null> } = liveSites;

export function siteFor(n: number, argv: readonly string[]): string | null {
  const flag = `--case${n}=`;
  const given = argv.find((a) => a.startsWith(flag));
  return given ? given.slice(flag.length) : (SITES.sites[String(n)] ?? null);
}

async function get(url: string) {
  return safeFetch(url, { timeoutMs: 15_000 });
}

/** `<link rel="alternate" hreflang="…" href="…">` annotations, as [lang, absolute href]. */
function hreflangOf(html: string, base: string): [string, string][] {
  const out: [string, string][] = [];
  for (const tag of html.match(/<link\b[^>]*>/gi) ?? []) {
    const attr = (name: string) =>
      new RegExp(`\\b${name}\\s*=\\s*["']([^"']*)["']`, 'i').exec(tag)?.[1] ?? null;
    const rel = attr('rel');
    const lang = attr('hreflang');
    const href = attr('href');
    if (!rel || !/\balternate\b/i.test(rel) || !lang || !href) continue;
    try {
      out.push([lang, new URL(href, base).href]);
    } catch {
      /* an href that is not a URL is not an annotation */
    }
  }
  return out;
}

/** Cases 1 and 3: the page's links to itself under a query, and whether the rule would flag them. */
async function queryVariants(url: string): Promise<[Outcome, string]> {
  const page = await get(url);
  const self = new URL(page.finalUrl);
  const variants = [
    ...new Set(
      extractPage(page.body, page.finalUrl)
        .links.map((l) => l.toUrl)
        .filter((to) => {
          const u = new URL(to);
          return u.pathname === self.pathname && u.search !== '' && u.search !== self.search;
        }),
    ),
  ].slice(0, MAX_FOLLOW);
  if (variants.length === 0) return ['SKIP', 'the page links no variant of itself'];
  const flagged: string[] = [];
  let judged = 0;
  for (const v of variants) {
    const r = await get(v);
    const canonical = extractPage(r.body, r.finalUrl).canonicalUrl;
    if (canonical === undefined) continue;
    judged += 1;
    if (!isQueryVariant(v, canonical)) flagged.push(v);
  }
  if (judged === 0) return ['SKIP', `${variants.length} variants, none declares another canonical`];
  return flagged.length === 0
    ? ['PASS', `${judged} variants keep their links`]
    : ['FAIL', `would flag ${flagged.join(', ')}`];
}

/** Case 2: every alternate is a valid code and names the page back. */
async function translations(url: string): Promise<[Outcome, string]> {
  const page = await get(url);
  const own = hreflangOf(page.body, page.finalUrl);
  if (own.length === 0) return ['SKIP', 'the page declares no translations'];
  const invalid = own.filter(([lang]) => !isValidHreflang(lang)).map(([lang]) => lang);
  const alternates = [...new Set(own.map(([, href]) => href))]
    .filter((h) => h !== page.finalUrl)
    .slice(0, MAX_FOLLOW);
  const noReturn: string[] = [];
  for (const a of alternates) {
    const r = await get(a);
    if (!hreflangOf(r.body, r.finalUrl).some(([, href]) => href === page.finalUrl))
      noReturn.push(a);
  }
  if (invalid.length || noReturn.length) {
    return [
      'FAIL',
      [
        invalid.length ? `invalid codes ${invalid.join(', ')}` : '',
        noReturn.length ? `no return from ${noReturn.join(', ')}` : '',
      ]
        .filter(Boolean)
        .join('; '),
    ];
  }
  return ['PASS', `${own.length} annotations, ${alternates.length} alternates name it back`];
}

/** Case 4: the audit's first fix is on a page that answered, and is a link fix with steps. */
async function blogFirst(url: string): Promise<[Outcome, string]> {
  const r = await runAudit({ url, pageCap: PAGE_CAP, ...AUDIT }, { engineV2: true });
  const ff = r.freeFix ?? null;
  if (ff === null) return ['SKIP', 'the audit names no first fix'];
  const target = r.pages.find((p) => p.url === ff.diagnosis.targetUrl);
  const ok = target?.statusCode === 200 && ff.prescription.suggestedLinks.length > 0;
  return [
    ok ? 'PASS' : 'FAIL',
    `${ff.diagnosis.targetUrl} (${target?.statusCode ?? 'not crawled'}), ${ff.prescription.suggestedLinks.length} links suggested`,
  ];
}

/** Case 5: graded, with no fix to make. */
async function healthy(url: string): Promise<[Outcome, string]> {
  const r = await runAudit({ url, pageCap: PAGE_CAP, ...AUDIT }, { engineV2: true });
  const fixes = r.prescriptions?.length ?? 0;
  const ok = r.grade !== null && (r.freeFix ?? null) === null;
  return [ok ? 'PASS' : 'FAIL', `grade ${r.grade ?? 'refused'}, ${fixes} fixes`];
}

/** Case 6: a complete crawl of a small site is refused as small, not as a partial read. */
async function tiny(url: string): Promise<[Outcome, string]> {
  const r = await runAudit({ url, pageCap: PAGE_CAP, ...AUDIT }, { engineV2: true });
  const triggers = r.refusal?.triggers ?? [];
  const pages = r.coverage?.gradeable ?? null;
  if (!triggers.length) return ['SKIP', `not refused (grade ${r.grade}); the site is not tiny`];
  const ok = triggers.includes('site_too_small_to_measure') && r.crawlHealth?.partial === false;
  return [ok ? 'PASS' : 'FAIL', `${triggers.join(', ')}; ${pages ?? '?'} gradeable pages`];
}

/** Case 7: an empty mount node is a confirmed absence, so the recommendation is made. */
async function appShell(url: string): Promise<[Outcome, string]> {
  const page = await get(url);
  const body = /<body\b[^>]*>([\s\S]*)<\/body>/i.exec(page.body)?.[1] ?? page.body;
  const text = body
    .replace(/<script\b[\s\S]*?<\/script\b[^>]*>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ');
  const rawWords = text.split(/\s+/).filter(Boolean).length;
  const emptyMount = /<div\b[^>]*\bid\s*=\s*["'](root|app|__next)["'][^>]*>\s*<\/div>/i.test(body);
  if (!emptyMount) return ['SKIP', `no empty mount node; ${rawWords} words in the HTML`];
  const v = jsContentVerdict({ rawWords, renderedWords: rawWords, confirmedAbsence: true });
  return [
    v.recommend && v.basis === 'confirmed_absence' ? 'PASS' : 'FAIL',
    `${v.basis}, ${v.confidence}; ${rawWords} words in the HTML`,
  ];
}

/** Case 8: a crawl stopped at its cap is partial, and the record says how much it read. */
async function partial(url: string): Promise<[Outcome, string]> {
  const r = await runAudit({ url, pageCap: PAGE_CAP, ...AUDIT }, { engineV2: true });
  const h = r.crawlHealth;
  if (!h) return ['FAIL', 'no crawl health recorded'];
  const ok = h.partial && r.coverage !== undefined && h.fetchedOk < h.discovered;
  return [ok ? 'PASS' : 'FAIL', `${h.fetchedOk} of ${h.discovered} read, partial ${h.partial}`];
}

const PROBES: Record<number, (url: string) => Promise<[Outcome, string]>> = {
  1: queryVariants,
  2: translations,
  3: queryVariants,
  4: blogFirst,
  5: healthy,
  6: tiny,
  7: appShell,
  8: partial,
};

/**
 * The exit status of a run: 1 when a row is FAIL, or when a row is SKIP and `--allow-skip` was not
 * passed; 0 otherwise. A run that did not check every case is incomplete, and fails by default.
 */
export function exitStatus(
  outcomes: readonly Outcome[],
  { allowSkip }: { allowSkip: boolean },
): 0 | 1 {
  if (outcomes.includes('FAIL')) return 1;
  if (!allowSkip && outcomes.includes('SKIP')) return 1;
  return 0;
}

async function main(argv: readonly string[]): Promise<number> {
  const started = Date.now();
  const rows: Row[] = [];
  for (const n of CASES) {
    const url = siteFor(n, argv);
    const name = NAMES[n]!;
    if (url === null) {
      rows.push({ n, name, url, outcome: 'SKIP', detail: `no site; pass --case${n}=<url>` });
      continue;
    }
    try {
      const [outcome, detail] = await PROBES[n]!(url);
      rows.push({ n, name, url, outcome, detail });
    } catch (e) {
      rows.push({ n, name, url, outcome: 'FAIL', detail: `error: ${(e as Error).message}` });
    }
  }

  const header = ['Case', 'Scenario', 'Site', 'Result', 'Detail'];
  const cells = rows.map((r) => [String(r.n), r.name, r.url ?? '-', r.outcome, r.detail]);
  const widths = header.map((h, i) => Math.max(h.length, ...cells.map((c) => c[i]!.length)));
  const line = (c: string[]) => c.map((x, i) => x.padEnd(widths[i]!)).join(' | ');
  console.log(line(header));
  console.log(widths.map((w) => '-'.repeat(w)).join('-|-'));
  for (const c of cells) console.log(line(c));
  const count = (o: Outcome) => rows.filter((r) => r.outcome === o).length;
  console.log(`\n${count('PASS')} pass, ${count('FAIL')} fail, ${count('SKIP')} skipped`);
  console.log(`run time ${((Date.now() - started) / 1000).toFixed(1)} s`);
  const allowSkip = argv.includes(ALLOW_SKIP);
  const status = exitStatus(
    rows.map((r) => r.outcome),
    { allowSkip },
  );
  if (status === 1 && count('FAIL') === 0) {
    console.log(`incomplete: a skipped case fails the run unless ${ALLOW_SKIP} is passed`);
  }
  return status;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (e: unknown) => {
      console.error(e);
      process.exit(1);
    },
  );
}
