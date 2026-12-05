import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { READABLE_FLOOR } from '../build/readable-point.js';
import { READABLE_GROUP_MIN_SIBLINGS } from './readable-groups.js';
import { FREE_MAX_RENDERS } from './sample.js';
import { renderRenderSpec, SPEC_URL } from './spec.js';

describe('docs/specs/v2/14-render.md', () => {
  it('is exactly what the code renders it to', () => {
    expect(readFileSync(SPEC_URL, 'utf8')).toBe(renderRenderSpec());
  });
});

/**
 * Text as a sentence reads, with line breaks, comment markers and indentation folded to one space, so a
 * claim split across two comment lines is still found.
 */
const flat = (text: string) => text.replace(/\s*\n\s*(?:\*(?!\/)\s?|\/\/\s?)?/g, ' ');

/** A file read as a sentence reads: every scan below goes through this. */
const readFlat = (url: URL) => flat(readFileSync(url, 'utf8'));

describe('the claim that sub-requests are checked one by one in our process', () => {
  // Browser Run's REST endpoint cannot call our code per request (ruling R1). The spec says so once;
  // nothing in the module or the spec may say the opposite.
  const CLAIM =
    /(?:every|each|all) sub-?requests? (?:goes|go|passes|pass|is|are) (?:through|checked by|sent to) (?:admitTargetUrl|admission|our (?:check|process)|(?:request )?interception)/i;
  const DIR = new URL('./', import.meta.url);
  const files = ['admission.ts', 'client.ts', 'policy.ts', 'run.ts', 'spec.ts'];

  it.each(files)('is not made in %s', (f) => {
    expect(readFlat(new URL(f, DIR))).not.toMatch(CLAIM);
  });

  it('is not made in the spec, which says the opposite', () => {
    const spec = flat(renderRenderSpec());
    expect(spec).not.toMatch(CLAIM);
    expect(spec).toContain('not by per-request interception in our process');
  });

  it('would be caught', () => {
    expect('Every sub-request goes through admitTargetUrl.').toMatch(CLAIM);
    expect(flat(' * every sub-request goes\n * through admitTargetUrl')).toMatch(CLAIM);
  });
});

describe('withdrawn claims', () => {
  // Sentences withdrawn after review, with the reason; none may come back in the module or the spec.
  const WITHDRAWN: [text: RegExp, why: string][] = [
    [
      /shows what a reader that runs no JavaScript gets/i,
      'inline scripts still run on the static side',
    ],
    [
      /the only thing that differs between the words/i,
      'inline scripts still run on the static side',
    ],
    [/never under-counted/i, 'a render can report more than any charge made for it'],
    [/which Cloudflare enforces/i, 'enforcement has not been observed'],
    [/holds each rule below to a test/i, 'Browser Run behaviour is held only by the live tests'],
    [/Fragments found only on challenge/i, 'a page quoting a marker is taken for a challenge'],
    [/It never throws for a page/i, 'replaced by what the code catches'],
    [
      /regular expression between slashes/i,
      'the live probe showed patterns applied as bare source, not wrapped in slashes',
    ],
    [
      /the WebSocket must be refused/i,
      'the live probe saw the WebSocket open with every rule sent',
    ],
    [/an HTTP date counts as none/i, 'a Retry-After date is now read'],
    [/an HTTP date or anything else/i, 'a Retry-After date is now read'],
    [
      /has not observed Browser Run reading or enforcing/i,
      'the live probe showed the patterns applied',
    ],
    [/longer than 16000 ms/i, 'the longest wait taken is now 60 s'],
    [/each rule refused its request/i, 'the probe covers some rules, not each'],
    [
      /with no page of this check in flight/i,
      'the daily budget is asked once per check, not per page',
    ],
    [
      /reservation is settled whatever happens to the page/i,
      'the daily budget is settled once per check, not per page',
    ],
    [/inline\b[^.]{0,120}\bstill runs/i, 'the static side sends setJavaScriptEnabled: false'],
    [
      /against the check[’']s cap and against today[’']s budget/i,
      'today\u2019s budget is asked once per check',
    ],
  ];
  const DIR = new URL('./', import.meta.url);
  const texts = [
    ...readdirSync(DIR)
      .filter((f) => f.endsWith('.ts') && f !== 'spec.test.ts')
      .map((f) => [f, readFlat(new URL(f, DIR))] as const),
    ['14-render.md', readFlat(SPEC_URL)] as const,
    [
      'worker-runbook.md',
      readFlat(new URL('../../../../../docs/ops/worker-runbook.md', import.meta.url)),
    ] as const,
  ];

  it.each(WITHDRAWN)('%s is gone (%s)', (text) => {
    expect(texts.filter(([, t]) => text.test(t)).map(([f]) => f)).toEqual([]);
  });

  it('finds a withdrawn sentence split across comment lines', () => {
    expect(flat(' * send two lists, which Cloudflare\n * enforces: resource types')).toMatch(
      WITHDRAWN.find(([re]) => re.source.includes('Cloudflare enforces'))![0],
    );
    expect(flat('A claim, which Cloudflare\n// enforces.')).toMatch(/which Cloudflare enforces/i);
  });

  it('reads each file folded, so no line break is left for a claim to hide behind', () => {
    expect(texts.filter(([, t]) => t.includes('\n')).map(([f]) => f)).toEqual([]);
  });

  it('reads the files it says it reads', () => {
    expect(texts.map(([f]) => f)).toContain('run.ts');
    expect(texts.length).toBeGreaterThan(10);
  });
});

describe('the Readable-point switch (CTO notes 058 and 059)', () => {
  it('is documented beside the graded phase it changes, with the numbers the code holds', () => {
    const spec = flat(renderRenderSpec());
    expect(spec).toContain('V2_READABLE_POINT');
    expect(spec).toContain('every graded page of the finished crawl');
    expect(spec).toContain(`${READABLE_GROUP_MIN_SIBLINGS} or more graded children`);
    expect(spec).toContain('`group_round`');
    expect(spec).toContain('`large_group`');
    expect(spec).toContain(
      `${READABLE_FLOOR.large_group_share * 100}% or more of the graded pages`,
    );
    expect(spec).toContain(`at most ${FREE_MAX_RENDERS}`);
  });
});
