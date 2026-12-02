/** fixtures/v2/content/quotable/draw-lib.ts: the sealed draw's pure parts, on synthetic WARC bytes and pages. */
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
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
  type CrawledPage,
  type Sheet,
  type Verdict,
} from '../../../fixtures/v2/content/quotable/draw-lib.js';
import { DRAWN } from '../../../fixtures/v2/content/quotable/freeze.js';
import sheetJson from '../../../fixtures/v2/content/quotable/sheet.json' with { type: 'json' };

const record = (headers: Record<string, string>, body: Buffer | string) => {
  const b = Buffer.isBuffer(body) ? body : Buffer.from(body, 'latin1');
  const head = [
    'WARC/1.0',
    ...Object.entries({ ...headers, 'Content-Length': String(b.length) }).map(
      ([k, v]) => `${k}: ${v}`,
    ),
  ].join('\r\n');
  return gzipSync(
    Buffer.concat([Buffer.from(`${head}\r\n\r\n`, 'latin1'), b, Buffer.from('\r\n\r\n')]),
  );
};
const response = (id: string, url: string, http: Buffer | string) =>
  record(
    {
      'WARC-Type': 'response',
      'WARC-Record-ID': id,
      'WARC-Target-URI': url,
      'WARC-Date': '2026-10-05T10:58:55Z',
    },
    http,
  );
const metadata = (to: string, lang = 'en', covered = 0.9, charset = 'UTF-8') =>
  record(
    { 'WARC-Type': 'metadata', 'WARC-Concurrent-To': to },
    `fetchTimeMs: 1\r\ncharset-detected: ${charset}\r\nlanguages-cld2: {"reliable":true,"languages":[{"code":"${lang}","text-covered":${covered}}]}\r\n`,
  );
const http = (body: Buffer | string, headers = 'Content-Type: text/html') =>
  Buffer.concat([
    Buffer.from(`HTTP/1.1 200 OK\r\n${headers}\r\n\r\n`, 'latin1'),
    Buffer.isBuffer(body) ? body : Buffer.from(body),
  ]);

describe('reading a WARC byte range', () => {
  const warc = Buffer.concat([
    response('<urn:a>', 'https://www.Example.org/a', http('<p>café</p>')),
    metadata('<urn:a>'),
    response(
      '<urn:b>',
      'https://b.test/x',
      http(Buffer.from('<p>caf\xe9</p>', 'latin1'), 'Content-Type: text/html'),
    ),
    metadata('<urn:b>', 'en', 0.9, 'windows-1252'),
  ]);

  it('starts at the first gzip member that holds a WARC record and drops a record cut off at the end', () => {
    const cut = Buffer.concat([
      Buffer.from([0x1f, 0x8b, 0x08, 0x00, 0x99]),
      Buffer.from('garbage'),
      warc,
      warc.subarray(0, 40),
    ]);
    const records = warcRecords(cut);
    expect(records.map((r) => r.headers['warc-type'])).toEqual([
      'response',
      'metadata',
      'response',
      'metadata',
    ]);
  });

  it('pairs each response with its metadata, decoding by the detected charset', () => {
    const pages = pagesOf(warcRecords(warc));
    expect(pages.map((p) => [p.host, p.captured, p.status, p.language?.code, p.html])).toEqual([
      ['example.org', '2026-10-05', 200, 'en', '<p>café</p>'],
      ['b.test', '2026-10-05', 200, 'en', '<p>café</p>'],
    ]);
  });

  it('reads a chunked, gzip-encoded body', () => {
    const z = gzipSync(Buffer.from('<h1>Tea</h1>'));
    const chunked = Buffer.concat([
      Buffer.from(`${z.length.toString(16)}\r\n`),
      z,
      Buffer.from('\r\n0\r\n\r\n'),
    ]);
    const w = Buffer.concat([
      response(
        '<urn:c>',
        'https://c.test/',
        http(
          chunked,
          'Content-Type: text/html\r\nTransfer-Encoding: chunked\r\nContent-Encoding: gzip',
        ),
      ),
      metadata('<urn:c>'),
    ]);
    expect(pagesOf(warcRecords(w))[0]!.html).toBe('<h1>Tea</h1>');
  });
});

describe('the pool', () => {
  const base: CrawledPage = {
    url: 'https://shop.test/tea',
    host: 'shop.test',
    captured: '2026-10-05',
    record_id: '<urn:x>',
    status: 200,
    content_type: 'text/html; charset=utf-8',
    html: '',
    language: { code: 'en', covered: 0.9, reliable: true },
  };
  it.each([
    [{}, null],
    [{ status: 301 }, 'status'],
    [{ content_type: 'application/pdf' }, 'type'],
    [{ host: '' }, 'host'],
    [{ host: 'labelled.test' }, 'excluded_host'],
    [{ url: 'https://shop.test/casino-bonus' }, 'unsuitable'],
    [{ language: { code: 'de', covered: 0.9, reliable: true } }, 'language'],
    [{ language: { code: 'en', covered: 0.5, reliable: true } }, 'language'],
    [{ language: { code: 'en', covered: 0.9, reliable: false } }, 'language'],
    [{ language: null }, 'language'],
  ] as [Partial<CrawledPage>, string | null][])('%j → %s', (change, why) => {
    expect(refusal({ ...base, ...change }, new Set(['labelled.test']))).toBe(why);
  });

  it('a host is lowercased and loses www.', () => {
    expect(hostOf('https://WWW.Tea.Example/x')).toBe('tea.example');
    expect(hostOf('not a url')).toBe('');
  });
});

describe('what the labeller is given', () => {
  const page = `<html><head><title>Green tea</title><link rel="stylesheet" href="https://cdn.test/a.css"><base href="https://x.test/"><meta http-equiv="refresh" content="0;url=https://x.test"><style>@import url(https://f.test/x.css); body{background:url("https://i.test/b.png")}</style><script>alert(1)</script></head>
<body onload="x()"><nav><h4>Menu</h4></nav><h1>Green tea</h1><p style="background:url(https://i.test/p.png)">Green tea has caffeine.</p><img src="https://i.test/t.png" srcset="a.png 1x" alt="A cup"><img src="https://i.test/u.png"><iframe src="https://v.test"></iframe><ul><li>Brew at 80 °C.</li></ul><h2>How much caffeine?</h2><a href="/more" ping="https://p.test">more</a><form action="https://f.test"><input type="image" src="https://i.test/btn.png"></form>
<script type="application/ld+json">{"@graph":[{"@type":"WebSite","description":"site"},{"@type":["Article"],"author":{"@type":"Person","name":"Ana"},"datePublished":"2025-08-14"}]}</script></body></html>`;

  it('the saved page makes no request when opened: no script, frame, stylesheet link, image source, ping or CSS url, and a CSP that blocks the rest', () => {
    const out = sanitise(page);
    for (const banned of [
      '<script',
      '<iframe',
      '<link',
      '<base',
      'http-equiv="refresh"',
      'src=',
      'srcset=',
      'ping=',
      'onload=',
      'url(',
      '@import',
      'action=',
    ]) {
      expect(out, banned).not.toContain(banned);
    }
    expect(out).toContain('Content-Security-Policy');
    expect(out).toContain("default-src 'none'");
    expect(out).toContain('[image: A cup]');
    expect(out).toContain('Green tea has caffeine.');
  });

  it('the text in reading order, headings marked with their level', () => {
    expect(visibleText(page)).toBe(
      'TITLE: Green tea\n\n[h4] Menu\n[h1] Green tea\nGreen tea has caffeine.\nBrew at 80 °C.\n[h2] How much caffeine?\n',
    );
  });

  it('every heading with text, chrome included', () => {
    expect(headingsOf(page)).toEqual([
      ['h4', 'Menu'],
      ['h1', 'Green tea'],
      ['h2', 'How much caffeine?'],
    ]);
  });

  it('the JSON-LD in plain words, read without the engine', () => {
    expect(jsonLdPlain(page)).toBe(
      'WebSite: description; no author, no date published | Article: author, date published; no description | Person: none of these; no description, no author, no date published',
    );
    expect(jsonLdPlain('<p>x</p>')).toBe('no JSON-LD');
    expect(jsonLdPlain('<script type="application/ld+json">{oops</script>')).toBe(
      'unreadable JSON-LD',
    );
  });
});

describe('the selection and the seal', () => {
  const hosts = ['a', 'a', 'b', 'c', 'd', 'e', 'f'];
  const v = (x: Verdict): Record<string, Verdict> => ({ q: x });
  const verdicts = [
    v('fail'),
    v('fail'),
    v('fail'),
    v('pass'),
    v('pass'),
    v('not_applicable'),
    v('fail'),
  ];

  it('takes perSide pages a side, one a host, only of that verdict; the same seed gives the same draw', () => {
    const pick = select(hosts, verdicts, ['q'], 2, prng('39398152'));
    expect(pick.q!.fail).toHaveLength(2);
    expect(new Set(pick.q!.fail.map((i) => hosts[i])).size).toBe(2);
    for (const i of pick.q!.fail) expect(verdicts[i]!.q).toBe('fail');
    expect([...pick.q!.pass].sort()).toEqual([3, 4]);
    expect(select(hosts, verdicts, ['q'], 2, prng('39398152'))).toEqual(pick);
  });

  it('throws when a side is short of distinct hosts', () => {
    expect(() => select(hosts, verdicts, ['q'], 3, prng('1'))).toThrow(
      'q has 2 pass pages of distinct hosts, needs 3',
    );
    expect(() => select(['a', 'a'], [v('fail'), v('fail')], ['q'], 2, prng('1'))).toThrow(
      'q has 1 fail',
    );
  });

  it('shuffle is a permutation, and the PRNG is seeded', () => {
    const s = shuffle([1, 2, 3, 4, 5], prng('ab12cd34'));
    expect([...s].sort()).toEqual([1, 2, 3, 4, 5]);
    expect(shuffle([1, 2, 3, 4, 5], prng('ab12cd34'))).toEqual(s);
    expect(prng('00000001')()).not.toBe(prng('00000002')());
  });

  it('the seal is the sha256 of the sorted lines, whatever order they came in', () => {
    const rows = [
      { id: 'p002', check: 'q', verdict: 'pass' as const },
      { id: 'p001', check: 'r', verdict: 'fail' as const },
      { id: 'p001', check: 'q', verdict: 'not_applicable' as const },
    ];
    const a = sealed(rows);
    expect(a.jsonl.split('\n')[0]).toBe('{"id":"p001","check":"q","verdict":"not_applicable"}');
    expect(sealed([...rows].reverse())).toEqual(a);
    expect(a.sha256).toBe(createHash('sha256').update(a.jsonl).digest('hex'));
  });
});

describe('the sheet', () => {
  const sheet = sheetJson as Sheet;
  it('asks exactly the drawn checks, once each, and allows the four answers', () => {
    expect(sheet.questions).toHaveLength(DRAWN.length);
    expect(new Set(sheet.questions.map((q) => q.key))).toEqual(new Set(DRAWN));
    expect(Object.keys(sheet.answers)).toEqual(['yes', 'no', 'na', 'unsure']);
  });

  it('renders every question with its yes, no and na, and an example line naming every key', () => {
    const md = sheetMarkdown(sheet);
    for (const q of sheet.questions) {
      for (const part of [q.question, q.yes, q.no, q.na]) expect(md).toContain(part);
    }
    const line = JSON.parse(md.split('```json\n')[1]!.split('\n')[0]!);
    expect(Object.keys(line.answers).sort()).toEqual([...DRAWN].sort());
  });

  it('names no rule, no verdict and no code word a labeller could anchor on', () => {
    const text = JSON.stringify(sheet);
    for (const w of [
      'HOOK',
      'CALL_TO_ACTION',
      'verdict',
      'fires',
      'firing',
      'candidate',
      'scored',
      'regex',
    ]) {
      expect(text, w).not.toContain(w);
    }
  });
});
