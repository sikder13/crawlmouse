/**
 * The sealed Quotable draw (e1 notes 008, 017). Run from packages/engine, on a tree that matches the freeze:
 *
 *   pnpm --filter @crawlmouse/engine exec tsx fixtures/v2/content/quotable/draw.ts \
 *     --out <dir> --exclude <hosts file> [--crawl CC-MAIN-2026-43] [--max-fetches 3000]
 *
 * 1. Refuses unless the rule code matches freeze.json; the freeze commit (the last commit that touched
 *    freeze.json) names the draw and seeds every random choice.
 * 2. Builds a pool from Common Crawl only: random byte ranges of random WARC files of one crawl, read
 *    from data.commoncrawl.org, one page a host, English, HTTP 200 HTML. It requests nothing from any
 *    site. Hosts in --exclude (v1 customers) and the 93 hosts of the old label set never enter it.
 * 3. Runs the frozen checks on each pool page until every drawn check has PER_SIDE pages it fails and
 *    PER_SIDE it passes, then picks them at random, one a host (draw-lib.ts select).
 * 4. Writes <out>/draw-<sha12>/labeller/ (the folder the labeller is given, with no verdict in it),
 *    <out>/draw-<sha12>/sealed/verdicts.jsonl (kept back until labels.jsonl is committed), and
 *    <out>/draw-<sha12>/manifest.json (committed: the pages, where each came from, and the verdicts'
 *    sha256). Prints counts only, never a page's verdict.
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { CANDIDATE_CHECKS } from '../../../../src/v2/content/candidates.js';
import { judgePage } from '../../../../src/v2/content/checks.js';
import { readPage } from '../../../../src/v2/content/read.js';
import labels from '../labels.json' with { type: 'json' };
import {
  headingsOf,
  hostOf,
  jsonLdPlain,
  pagesOf,
  prng,
  refusal,
  sanitise,
  sealed,
  select,
  sheetMarkdown,
  shuffle,
  visibleText,
  warcRecords,
  type Sheet,
  type Verdict,
} from './draw-lib.js';
import { DRAWN, PER_SIDE, freezeRecord, type Drawn } from './freeze.js';
import sheet from './sheet.json' with { type: 'json' };

const arg = (name: string, fallback?: string): string => {
  const i = process.argv.indexOf(`--${name}`);
  const v = i === -1 ? fallback : process.argv[i + 1];
  if (v === undefined) throw new Error(`draw: --${name} is required`);
  return v;
};
const OUT = arg('out');
const CRAWL = arg('crawl', 'CC-MAIN-2026-43');
const MAX_FETCHES = Number(arg('max-fetches', '3000'));
const RANGE_BYTES = 2_000_000;
/** WARC files of a crawl run about 1 GB; an offset past a file's end gets a 416 and another try. */
const MAX_OFFSET = 900_000_000;
const CC = 'https://data.commoncrawl.org';

// 1. the freeze
const here = new URL('.', import.meta.url).pathname;
const frozen = JSON.parse(readFileSync(join(here, 'freeze.json'), 'utf8'));
if (JSON.stringify(freezeRecord()) !== JSON.stringify(frozen))
  throw new Error('draw: the rule code does not match freeze.json; commit a new freeze first');
const freezeSha = execFileSync(
  'git',
  ['log', '-1', '--format=%H', '--', join(here, 'freeze.json')],
  {
    encoding: 'utf8',
  },
).trim();
if (!/^[0-9a-f]{40}$/.test(freezeSha)) throw new Error('draw: freeze.json is not committed');
const rnd = prng(freezeSha);
const dir = join(OUT, `draw-${freezeSha.slice(0, 12)}`);

const excludeFile = readFileSync(arg('exclude'), 'utf8');
const excluded = new Set([
  ...excludeFile
    .split('\n')
    .map((h) => hostOf(`https://${h.trim()}`))
    .filter(Boolean),
  ...labels.pages.map((p) => hostOf(p.url)),
]);

// 2. the network: polite, one request at a time, backing off when Common Crawl asks
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function get(url: string, range?: [number, number]): Promise<Buffer | null> {
  for (let attempt = 0; attempt < 7; attempt++) {
    try {
      const res = await fetch(
        url,
        range ? { headers: { range: `bytes=${range[0]}-${range[1]}` } } : {},
      );
      if (res.status === 416) return null;
      if (res.ok) return Buffer.from(await res.arrayBuffer());
      if (res.status !== 503 && res.status !== 429)
        throw new Error(`draw: ${url} answered ${res.status}`);
    } catch (e) {
      // A connection Common Crawl dropped is retried like a 503; an answer we refuse is not.
      if (e instanceof Error && e.message.startsWith('draw:')) throw e;
    }
    await pause(5_000 * 2 ** attempt);
  }
  throw new Error(`draw: ${url} kept failing`);
}

const paths = gunzipSync((await get(`${CC}/crawl-data/${CRAWL}/warc.paths.gz`))!)
  .toString('utf8')
  .split('\n')
  .filter(Boolean);

// 3. the pool, checked as it grows
type PoolPage = {
  url: string;
  host: string;
  captured: string;
  warc: string;
  range_start: number;
  record_id: string;
  html: string;
  verdicts: Record<Drawn, Verdict>;
};
const pool: PoolPage[] = [];
const hosts = new Set<string>();
const refused: Record<string, number> = {};
const tally = Object.fromEntries(DRAWN.map((c) => [c, { fail: 0, pass: 0 }])) as Record<
  Drawn,
  { fail: number; pass: number }
>;
const enough = () => DRAWN.every((c) => tally[c].fail >= PER_SIDE && tally[c].pass >= PER_SIDE);
let fetches = 0;
let seen = 0;

const verdictsOf = (html: string): Record<Drawn, Verdict> => {
  const product = judgePage(readPage(html));
  const c = CANDIDATE_CHECKS;
  return {
    question_headings: product.question_headings,
    schema_with_description: product.schema_with_description,
    author_and_date: product.author_and_date,
    opens_with_subject: c.opens_with_subject.judge(c.opens_with_subject.read(html)),
    heading_order: c.heading_order.judge(c.heading_order.read(html)),
  };
};

while (!enough() && fetches < MAX_FETCHES) {
  const warc = paths[Math.floor(rnd() * paths.length)]!;
  const start = Math.floor(rnd() * MAX_OFFSET);
  fetches++;
  const bytes = await get(`${CC}/${warc}`, [start, start + RANGE_BYTES - 1]);
  await pause(1_000);
  if (bytes === null) continue;
  for (const page of pagesOf(warcRecords(bytes))) {
    seen++;
    const why = hosts.has(page.host) ? 'host_already_in_pool' : refusal(page, excluded);
    if (why !== null) {
      refused[why] = (refused[why] ?? 0) + 1;
      continue;
    }
    hosts.add(page.host);
    const verdicts = verdictsOf(page.html);
    for (const c of DRAWN)
      if (verdicts[c] === 'fail' || verdicts[c] === 'pass') tally[c][verdicts[c]]++;
    pool.push({ ...page, warc, range_start: start, verdicts });
  }
  if (fetches % 25 === 0)
    console.log(`fetches ${fetches}, pool ${pool.length}`, JSON.stringify(tally));
}
if (!enough())
  throw new Error(`draw: ${MAX_FETCHES} fetches left a side short: ${JSON.stringify(tally)}`);

// 4. the selection, the labeller's folder, the seal
const chosen = select(
  pool.map((p) => p.host),
  pool.map((p) => p.verdicts),
  DRAWN,
  PER_SIDE,
  rnd,
);
const picked = shuffle(
  [...new Set(Object.values(chosen).flatMap((s) => [...s.fail, ...s.pass]))],
  rnd,
);
const ids = picked.map((_, k) => `p${String(k + 1).padStart(3, '0')}`);

const lab = join(dir, 'labeller');
for (const d of [join(lab, 'html'), join(lab, 'text'), join(dir, 'sealed')])
  mkdirSync(d, { recursive: true });
const lines: string[] = [];
const template: string[] = [];
const rows: { id: string; check: string; verdict: Verdict }[] = [];
const manifestPages = picked.map((i, k) => {
  const p = pool[i]!;
  const id = ids[k]!;
  const html = sanitise(p.html);
  writeFileSync(join(lab, 'html', `${id}.html`), html);
  writeFileSync(join(lab, 'text', `${id}.txt`), visibleText(p.html));
  lines.push(
    JSON.stringify({
      id,
      url: p.url,
      captured: p.captured,
      html: `html/${id}.html`,
      text: `text/${id}.txt`,
      jsonld_plain: jsonLdPlain(p.html),
      headings: headingsOf(p.html),
    }),
  );
  template.push(
    JSON.stringify({
      id,
      labeller: '',
      answers: Object.fromEntries(DRAWN.map((c) => [c, ['', '']])),
    }),
  );
  for (const c of DRAWN) rows.push({ id, check: c, verdict: p.verdicts[c] });
  return {
    id,
    url: p.url,
    host: p.host,
    captured: p.captured,
    warc: p.warc,
    range_start: p.range_start,
    range_bytes: RANGE_BYTES,
    record_id: p.record_id,
    html_sha256: createHash('sha256').update(p.html).digest('hex'),
  };
});
writeFileSync(join(lab, 'pages.jsonl'), `${lines.join('\n')}\n`);
writeFileSync(join(lab, 'labels.template.jsonl'), `${template.join('\n')}\n`);
writeFileSync(join(lab, 'sheet.json'), `${JSON.stringify(sheet, null, 2)}\n`);
writeFileSync(join(lab, 'sheet.md'), sheetMarkdown(sheet as Sheet));
const seal = sealed(rows);
writeFileSync(join(dir, 'sealed', 'verdicts.jsonl'), seal.jsonl);
const manifest = {
  freeze_sha: freezeSha,
  crawl: CRAWL,
  drawn: DRAWN,
  per_side: PER_SIDE,
  pool: { fetches, records_read: seen, pages: pool.length, refused, applicable: tally },
  excluded_hosts: {
    count: excluded.size,
    sha256: createHash('sha256')
      .update([...excluded].sort().join('\n'))
      .digest('hex'),
  },
  pages: manifestPages,
  verdicts_sha256: seal.sha256,
};
writeFileSync(join(dir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(
  `draw-${freezeSha.slice(0, 12)}: ${ids.length} pages from a pool of ${pool.length} (${fetches} fetches); verdicts sealed, sha256 ${seal.sha256}`,
);
