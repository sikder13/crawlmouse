/**
 * The sealed draw's pure parts (e1 notes 008, 017): reading Common Crawl WARC bytes into pages, the
 * pool's filters, what the labeller is given, the seeded selection and the seal. draw.ts does the
 * network and the files; everything here runs without either (quotable-draw.test.ts).
 */
import { createHash } from 'node:crypto';
import { gunzipSync, constants as zc, brotliDecompressSync, inflateSync } from 'node:zlib';
import * as cheerio from 'cheerio';

// ── randomness: every choice the draw makes comes from one seed, the freeze sha ──

/** A PRNG (mulberry32) seeded from the first 8 hex digits of `seedHex`. */
export function prng(seedHex: string): () => number {
  let a = Number.parseInt(seedHex.slice(0, 8), 16) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle<T>(items: readonly T[], rnd: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

// ── WARC ──

export interface WarcRecord {
  headers: Record<string, string>;
  body: Buffer;
}

/**
 * The WARC records in `bytes`, a byte range of a .warc.gz that may start and end inside a gzip member:
 * the stream is read from the first member that decompresses to `WARC/1.0`, and a record cut off at the
 * end of the range is dropped.
 */
export function warcRecords(bytes: Buffer): WarcRecord[] {
  let raw: Buffer | null = null;
  for (let i = bytes.indexOf(GZIP); i !== -1 && raw === null; i = bytes.indexOf(GZIP, i + 1)) {
    try {
      const out = gunzipSync(bytes.subarray(i), { finishFlush: zc.Z_SYNC_FLUSH });
      if (out.subarray(0, 8).toString('latin1') === 'WARC/1.0') raw = out;
    } catch {
      // not a member start
    }
  }
  if (raw === null) return [];
  const records: WarcRecord[] = [];
  let pos = 0;
  while (pos < raw.length) {
    const start = raw.indexOf('WARC/1.0\r\n', pos, 'latin1');
    if (start === -1) break;
    const headEnd = raw.indexOf('\r\n\r\n', start, 'latin1');
    if (headEnd === -1) break;
    const headers = parseHeaders(
      raw.subarray(start, headEnd).toString('utf8').split('\r\n').slice(1),
    );
    const length = Number(headers['content-length']);
    const bodyStart = headEnd + 4;
    if (!Number.isFinite(length) || bodyStart + length > raw.length) break;
    records.push({ headers, body: raw.subarray(bodyStart, bodyStart + length) });
    pos = bodyStart + length;
  }
  return records;
}
const GZIP = Buffer.from([0x1f, 0x8b, 0x08]);

function parseHeaders(lines: readonly string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of lines) {
    const k = line.indexOf(':');
    if (k > 0) out[line.slice(0, k).trim().toLowerCase()] = line.slice(k + 1).trim();
  }
  return out;
}

export interface CrawledPage {
  url: string;
  host: string;
  /** The capture's date, YYYY-MM-DD. */
  captured: string;
  record_id: string;
  status: number;
  content_type: string;
  html: string;
  /** cld2's first language, its share of the text, and whether cld2 called it reliable. */
  language: { code: string; covered: number; reliable: boolean } | null;
}

/** Each response record with the metadata record that names it (WARC-Concurrent-To). */
export function pagesOf(records: readonly WarcRecord[]): CrawledPage[] {
  const meta = new Map<string, Record<string, string>>();
  for (const r of records) {
    if (r.headers['warc-type'] !== 'metadata') continue;
    const to = r.headers['warc-concurrent-to'];
    if (to) meta.set(to, parseHeaders(r.body.toString('utf8').split(/\r?\n/)));
  }
  const pages: CrawledPage[] = [];
  for (const r of records) {
    if (r.headers['warc-type'] !== 'response') continue;
    const id = r.headers['warc-record-id'];
    const url = r.headers['warc-target-uri'];
    if (!id || !url) continue;
    const http = parseHttp(r.body);
    if (http === null) continue;
    const m = meta.get(id);
    const html = decode(http.body, http.headers, m?.['charset-detected']);
    if (html === null) continue;
    pages.push({
      url,
      host: hostOf(url),
      captured: (r.headers['warc-date'] ?? '').slice(0, 10),
      record_id: id,
      status: http.status,
      content_type: (http.headers['content-type'] ?? '').toLowerCase(),
      html,
      language: languageOf(m?.['languages-cld2']),
    });
  }
  return pages;
}

function parseHttp(block: Buffer) {
  const end = block.indexOf('\r\n\r\n', 0, 'latin1');
  if (end === -1) return null;
  const lines = block.subarray(0, end).toString('latin1').split('\r\n');
  const status = Number(/^HTTP\/[\d.]+\s+(\d{3})/.exec(lines[0] ?? '')?.[1]);
  if (!Number.isFinite(status)) return null;
  return { status, headers: parseHeaders(lines.slice(1)), body: block.subarray(end + 4) };
}

function decode(
  body: Buffer,
  headers: Record<string, string>,
  detected: string | undefined,
): string | null {
  let bytes = body;
  try {
    if (/chunked/i.test(headers['transfer-encoding'] ?? '')) bytes = dechunk(bytes);
    const enc = (headers['content-encoding'] ?? '').toLowerCase();
    if (enc.includes('gzip') && bytes[0] === 0x1f) bytes = gunzipSync(bytes);
    else if (enc.includes('br')) bytes = brotliDecompressSync(bytes);
    else if (enc.includes('deflate')) bytes = inflateSync(bytes);
  } catch {
    return null;
  }
  const label =
    detected ?? /charset=([^;\s]+)/i.exec(headers['content-type'] ?? '')?.[1] ?? 'utf-8';
  try {
    return new TextDecoder(label.toLowerCase()).decode(bytes);
  } catch {
    return new TextDecoder('utf-8').decode(bytes);
  }
}

function dechunk(b: Buffer): Buffer {
  const parts: Buffer[] = [];
  let pos = 0;
  for (;;) {
    const eol = b.indexOf('\r\n', pos, 'latin1');
    if (eol === -1) break;
    const size = Number.parseInt(b.subarray(pos, eol).toString('latin1'), 16);
    if (!Number.isFinite(size) || size === 0) break;
    parts.push(b.subarray(eol + 2, eol + 2 + size));
    pos = eol + 2 + size + 2;
  }
  return Buffer.concat(parts);
}

function languageOf(cld2: string | undefined): CrawledPage['language'] {
  if (!cld2) return null;
  try {
    const v = JSON.parse(cld2) as {
      reliable?: boolean;
      languages?: { code?: string; 'text-covered'?: number }[];
    };
    const first = v.languages?.[0];
    if (!first?.code) return null;
    return { code: first.code, covered: first['text-covered'] ?? 0, reliable: v.reliable === true };
  } catch {
    return null;
  }
}

// ── the pool ──

/** A page's host, lowercased, without a leading `www.`. */
export const hostOf = (url: string): string => {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
};

/** Hosts and URLs the pool never takes: adult and gambling sites, which no labeller should be sent. */
export const UNSUITABLE = /porn|xxx|sex|escort|casino|gambl|betting|\bbet\b|hentai|nsfw/i;

/** Pages of at least this share of reliable English text: the CTA and hook rules read English. */
export const MIN_ENGLISH = 0.6;

/** Why a page stays out of the pool, or null when it may enter. */
export function refusal(p: CrawledPage, excluded: ReadonlySet<string>): string | null {
  if (p.status !== 200) return 'status';
  if (!p.content_type.startsWith('text/html')) return 'type';
  if (!p.host) return 'host';
  if (excluded.has(p.host)) return 'excluded_host';
  if (UNSUITABLE.test(p.url)) return 'unsuitable';
  const l = p.language;
  if (!l || !l.reliable || l.code !== 'en' || l.covered < MIN_ENGLISH) return 'language';
  return null;
}

// ── what the labeller is given ──

/**
 * The page as saved, made safe to open offline: scripts, frames, embeds, links to other resources,
 * redirects and event handlers removed; images replaced by their alt text; and a Content-Security-Policy
 * that blocks any request the markup could still make. Opening it sends nothing to the site.
 */
export function sanitise(html: string): string {
  const $ = cheerio.load(html);
  $(
    'script, noscript, iframe, frame, frameset, object, embed, applet, link, base, portal',
  ).remove();
  $('meta[http-equiv]').remove();
  $('img, picture, source, video, audio, track, input[type="image"]').each((_, el) => {
    const alt = $(el).attr('alt');
    if (el.tagName === 'img' && alt) $(el).replaceWith(`<span>[image: ${escape(alt)}]</span>`);
    else $(el).remove();
  });
  $('*').each((_, el) => {
    for (const name of Object.keys((el as { attribs?: Record<string, string> }).attribs ?? {})) {
      const value = $(el).attr(name) ?? '';
      if (
        /^on/i.test(name) ||
        /^(src|srcset|poster|background|ping|formaction|action|data)$/i.test(name)
      )
        $(el).removeAttr(name);
      else if (name === 'style' && /url\s*\(|@import/i.test(value)) $(el).removeAttr(name);
    }
  });
  $('style').each((_, el) => {
    $(el).text(
      $(el)
        .text()
        .replace(/@import[^;]*;?/gi, '')
        .replace(/url\s*\([^)]*\)/gi, 'none'),
    );
  });
  const head = $('head').length ? $('head') : $('html').prepend('<head></head>').find('head');
  head.prepend(
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data:; font-src data:">',
  );
  head.prepend('<meta charset="utf-8">');
  return $.html();
}

const escape = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const squash = (s: string) => s.replace(/\s+/g, ' ').trim();

/** The visible text in reading order: the title, then each heading, paragraph and list item, a line each. */
export function visibleText(html: string): string {
  const $ = cheerio.load(html);
  $('script, style, noscript, template, svg').remove();
  const lines = [`TITLE: ${squash($('title').first().text())}`, ''];
  $('body')
    .find('h1, h2, h3, h4, h5, h6, p, li, td, dd, dt, blockquote, figcaption')
    .each((_, el) => {
      if ($(el).find('p, li, h1, h2, h3, h4, h5, h6, blockquote').length > 0) return;
      const t = squash($(el).text());
      if (t) lines.push(/^h[1-6]$/.test(el.tagName) ? `[${el.tagName}] ${t}` : t);
    });
  return `${lines.join('\n')}\n`;
}

/** Every heading with text, in document order, site chrome included, each cut to 200 characters. */
export function headingsOf(html: string): [string, string][] {
  const $ = cheerio.load(html);
  $('script, style, noscript, template').remove();
  return $('h1, h2, h3, h4, h5, h6')
    .map((_, el) => [[el.tagName.toLowerCase(), squash($(el).text()).slice(0, 200)]])
    .get()
    .filter(([, t]) => t !== '') as [string, string][];
}

/**
 * The JSON-LD in plain words, read here and not by the engine's reader, so the labeller's view of the
 * markup does not share its parser: each node's type and which of a description, an author and a
 * publication date it states. "no JSON-LD" when there is none; "unreadable JSON-LD" for a block that
 * does not parse.
 */
export function jsonLdPlain(html: string): string {
  const $ = cheerio.load(html);
  const parts: string[] = [];
  $('script[type="application/ld+json"]').each((_, el) => {
    let data: unknown;
    try {
      data = JSON.parse($(el).text());
    } catch {
      parts.push('unreadable JSON-LD');
      return;
    }
    const visit = (v: unknown): void => {
      if (Array.isArray(v)) return v.forEach(visit);
      if (v === null || typeof v !== 'object') return;
      const o = v as Record<string, unknown>;
      if (o['@graph']) visit(o['@graph']);
      const type = o['@type'];
      if (type !== undefined) {
        const has = (k: string) => {
          const x = o[k];
          return x !== undefined && x !== null && x !== '' && !(Array.isArray(x) && x.length === 0);
        };
        const stated = [
          has('description') ? 'description' : null,
          has('author') ? 'author' : null,
          has('datePublished') ? 'date published' : null,
        ].filter(Boolean);
        const missing = ['description', 'author', 'date published'].filter(
          (x) => !stated.includes(x),
        );
        const name = (Array.isArray(type) ? type : [type]).map(String).join('/');
        parts.push(
          `${name}: ${stated.length ? stated.join(', ') : 'none of these'}; no ${missing.join(', no ') || '—'}`.replace(
            /; no —$/,
            '',
          ),
        );
      }
      for (const [k, x] of Object.entries(o)) if (k !== '@graph' && typeof x === 'object') visit(x);
    };
    visit(data);
  });
  return parts.length ? parts.join(' | ') : 'no JSON-LD';
}

// ── selection and the seal ──

export type Verdict = 'pass' | 'fail' | 'not_applicable' | 'unread';

/**
 * For each check, PER_SIDE pages it fails and PER_SIDE it passes, each from a different host, chosen
 * at random (`rnd`) from the pool; a check short of either side throws, naming what it had.
 * Returns the chosen pool indices for each check and side.
 */
export function select(
  hosts: readonly string[],
  verdicts: readonly Record<string, Verdict>[],
  checks: readonly string[],
  perSide: number,
  rnd: () => number,
): Record<string, { fail: number[]; pass: number[] }> {
  const out: Record<string, { fail: number[]; pass: number[] }> = {};
  for (const check of checks) {
    out[check] = { fail: [], pass: [] };
    for (const side of ['fail', 'pass'] as const) {
      const seen = new Set<string>();
      for (const i of shuffle(
        verdicts.map((_, k) => k).filter((k) => verdicts[k]![check] === side),
        rnd,
      )) {
        if (out[check]![side].length === perSide) break;
        if (seen.has(hosts[i]!)) continue;
        seen.add(hosts[i]!);
        out[check]![side].push(i);
      }
      if (out[check]![side].length < perSide)
        throw new Error(
          `select: ${check} has ${out[check]![side].length} ${side} pages of distinct hosts, needs ${perSide}`,
        );
    }
  }
  return out;
}

/** The verdicts file's lines, sorted by id then check, and the sha256 the draw commit holds of it. */
export function sealed(rows: readonly { id: string; check: string; verdict: Verdict }[]) {
  const sorted = [...rows].sort((a, b) =>
    a.id === b.id ? (a.check < b.check ? -1 : 1) : a.id < b.id ? -1 : 1,
  );
  const jsonl =
    sorted.map((r) => JSON.stringify({ id: r.id, check: r.check, verdict: r.verdict })).join('\n') +
    '\n';
  return { jsonl, sha256: createHash('sha256').update(jsonl).digest('hex') };
}

// ── the sheet ──

export interface Sheet {
  title: string;
  answers: Record<string, string>;
  for_every_page: string[];
  questions: {
    key: string;
    question: string;
    how: string;
    yes: string;
    no: string;
    na: string;
    quote: string;
  }[];
}

/** sheet.md, rendered from sheet.json, with an example labels.jsonl line built from the same keys. */
export function sheetMarkdown(s: Sheet): string {
  const example = {
    id: 'p001',
    labeller: 'L1',
    answers: Object.fromEntries(s.questions.map((q) => [q.key, ['yes', `<${q.quote}>`]])),
  };
  return [
    `# ${s.title}`,
    '',
    ...s.for_every_page.map((l) => `- ${l}`),
    '',
    'Answers: ' +
      Object.entries(s.answers)
        .map(([k, v]) => `\`${k}\` (${v})`)
        .join(', ') +
      '.',
    '',
    ...s.questions.flatMap((q, i) => [
      `## ${i + 1}. ${q.question} (\`${q.key}\`)`,
      '',
      q.how,
      '',
      `- **yes**: ${q.yes}`,
      `- **no**: ${q.no}`,
      `- **na**: ${q.na}`,
      `- Quote: ${q.quote}.`,
      '',
    ]),
    '## What to hand back',
    '',
    '`labels.jsonl`, one line a page, every question answered. Start from `labels.template.jsonl`. A line looks like:',
    '',
    '```json',
    JSON.stringify(example),
    '```',
    '',
  ].join('\n');
}
