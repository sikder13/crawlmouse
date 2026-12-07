/**
 * structureOnce: a check is regraded once per fix and more, and the link structure is rebuilt only
 * when the graph changes. What it keeps must be what structureOf would give, for every input; the
 * key must cover every field structureOf reads; and the effects must be the same with or without it.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { guardInputs } from '../../../fixtures/v2/grade/guard.js';
import { blogSite } from '../../../fixtures/v2/grade/sites.js';
import { aiLetterFrom } from '../build/ai-letter.js';
import { effectsWith, fixRecordsOf } from '../build/ai-letter-effects.js';
import type { Detection } from '../detectors/types.js';
import { applyFix, COUNTED, effectsOf, type FixRecord, type Regrades } from './effects.js';
import { gradeCheck } from './index.js';
import {
  STRUCTURE_READS,
  structureOf,
  structureOnce,
  type StructureOf,
  type TechnicalSeoInput,
} from './technical-seo.js';

/** Regrades that keep what they compute, building structures with `compute`. */
const keptWith = (compute: StructureOf): Regrades => ({
  structureFor: structureOnce(compute),
  applied: new WeakMap(),
});

/** Regrades that keep nothing: every regrade applies its fix and builds its structure afresh. */
const plainWith = (compute: StructureOf): Regrades => ({ structureFor: compute, applied: null });

/** structureOf, counting its calls. */
function counting() {
  const calls = { n: 0 };
  const compute: StructureOf = (input) => {
    calls.n++;
    return structureOf(input);
  };
  return { calls, compute };
}

const seoOf = () => gradeCheck(blogSite(8, 2).input).inputs.seo;

describe('structureOnce', () => {
  it('computes once for inputs that differ only outside what structureOf reads', () => {
    const { calls, compute } = counting();
    const once = structureOnce(compute);
    const seo = seoOf();
    const first = once(seo);
    const again = once({
      ...seo,
      detections: [],
      refusal: { ...seo.refusal, crawlTruncated: !seo.refusal.crawlTruncated },
    });
    expect(calls.n).toBe(1);
    expect(again).toBe(first);
    expect(first).toEqual(structureOf(seo));
  });

  // §10: the key is varied on each attribute it reads, one at a time, with the rest kept
  const varied: Record<
    (typeof STRUCTURE_READS)[number],
    (s: TechnicalSeoInput) => TechnicalSeoInput
  > = {
    pages: (s) => ({ ...s, pages: [...s.pages] }),
    edges: (s) => ({ ...s, edges: [...s.edges] }),
    added_links: (s) => ({ ...s, added_links: [...s.added_links] }),
    homepage_url: (s) => ({ ...s, homepage_url: `${s.homepage_url}#other` }),
    homepage_client_rendered: (s) => ({
      ...s,
      homepage_client_rendered: !s.homepage_client_rendered,
    }),
  };
  for (const field of STRUCTURE_READS) {
    it(`computes again when ${field} changes, and gives what structureOf gives`, () => {
      const { calls, compute } = counting();
      const once = structureOnce(compute);
      const seo = seoOf();
      once(seo);
      const other = varied[field](seo);
      expect(once(other)).toEqual(structureOf(other));
      expect(calls.n).toBe(2);
    });
  }

  it('STRUCTURE_READS is exactly the fields structureOf reads, and it hands `input` on to nothing', () => {
    const source = readFileSync(new URL('./technical-seo.ts', import.meta.url), 'utf8');
    const { fields, whole } = readsOf(source, 'structureOf');
    expect(whole, 'structureOf passes `input` on whole: its reads cannot be listed').toEqual([]);
    expect([...fields].sort()).toEqual([...STRUCTURE_READS].sort());
  });

  it('the source reader sees a field read and an `input` handed on whole', () => {
    const planted = [
      'export function structureOf(input: TechnicalSeoInput) {',
      '  const a = input.pages;',
      '  const b = helper(input);',
      '  return input.homepage_url + a + b;',
      '}',
      '',
    ].join('\n');
    const { fields, whole } = readsOf(planted, 'structureOf');
    expect([...fields].sort()).toEqual(['homepage_url', 'pages']);
    expect(whole).toEqual(['helper(input)']);
  });
});

/** The `input.<field>` reads in a function's body, and each use of `input` not followed by a field. */
function readsOf(source: string, name: string) {
  const start = source.indexOf(`export function ${name}(input`);
  if (start < 0) throw new Error(`no function ${name}(input`);
  const end = source.indexOf('\n}\n', start);
  const body = source.slice(source.indexOf('{', start) + 1, end);
  const fields = new Set([...body.matchAll(/\binput\.(\w+)/g)].map((m) => m[1]!));
  const whole = [...body.matchAll(/\w*\(?\binput\b(?!\.)\)?/g)].map((m) => m[0]);
  return { fields, whole };
}

/**
 * Freeze an object graph, so that an assignment to any property in it throws (the modules are
 * strict). Freezing does not stop a Map's `set` or a Set's `add`, so a graph holding either is
 * refused rather than half frozen.
 */
function deepFreeze<T>(o: T, seen = new WeakSet<object>()): T {
  if (typeof o !== 'object' || o === null || seen.has(o)) return o;
  if (o instanceof Map || o instanceof Set)
    throw new Error('deepFreeze: a Map or Set is not frozen');
  seen.add(o);
  for (const v of Object.values(o)) deepFreeze(v, seen);
  return Object.freeze(o);
}

/** Each example site of the grade guard, as effectsOf is given it: its inputs and detected fixes. */
function guardChecks() {
  return Object.entries(guardInputs()).map(([name, { input, access }]) => {
    const grades = gradeCheck(input);
    const fixes = fixRecordsOf(grades, access ?? [], input.structure, []).filter(
      (f) => f.record.state === 'detected',
    );
    return { name, inputs: deepFreeze(grades.inputs), fixes };
  });
}

describe('the effects, with the structure kept', () => {
  const checks = guardChecks();

  it('the example sites hold fixes that change the graph and fixes that do not', () => {
    const types = new Set(checks.flatMap((c) => c.fixes.map((f) => f.record.type)));
    expect(checks.length).toBeGreaterThan(5);
    for (const t of ['orphan_pages', 'redirect_chain']) expect(types).toContain(t);
    expect(checks.some((c) => c.fixes.some((f) => f.family !== 'structure'))).toBe(true);
  });

  for (const { name, inputs, fixes } of checks) {
    it(`are what they are without it, on frozen inputs: ${name}`, () => {
      const plain = counting();
      const kept = counting();
      expect(effectsOf(inputs, fixes, COUNTED, keptWith(kept.compute))).toEqual(
        effectsOf(inputs, fixes, COUNTED, plainWith(plain.compute)),
      );
      expect(effectsWith(inputs, fixes, aiLetterFrom)).toEqual(
        effectsWith(inputs, fixes, aiLetterFrom, COUNTED, plainWith(structureOf)),
      );
      expect(kept.calls.n).toBeLessThanOrEqual(plain.calls.n);
    });

    it(`one Regrades over both passes: the second rebuilds nothing the first built: ${name}`, () => {
      const shared = counting();
      const regrades = keptWith(shared.compute);
      const four = effectsOf(inputs, fixes, COUNTED, regrades);
      const first = shared.calls.n;
      const letter = effectsWith(inputs, fixes, aiLetterFrom, COUNTED, regrades);
      const extra = shared.calls.n - first;
      // the same pass alone, sharing nothing, for what it would have built
      const alone = counting();
      effectsWith(inputs, fixes, aiLetterFrom, COUNTED, keptWith(alone.compute));
      // the check and each fix alone are shared; a chain the letter ranks in another order is not
      expect(extra).toBeLessThan(alone.calls.n);
      const rank = (e: typeof four) => [...e.byFix].map(([k, v]) => [k, v.rank]).sort();
      if (JSON.stringify(rank(four)) === JSON.stringify(rank(letter))) expect(extra).toBe(0);
      expect(four).toEqual(effectsOf(inputs, fixes, COUNTED, plainWith(structureOf)));
      expect(letter).toEqual(
        effectsWith(inputs, fixes, aiLetterFrom, COUNTED, plainWith(structureOf)),
      );
    });
  }

  it('applyFix writes nothing it is given on the branches the example sites do not reach', () => {
    const g = gradeCheck(blogSite(8, 2).input).inputs;
    const tally = { passing: 1, decided: 3, unread: 0 };
    // the homepage's links generic, so the anchor fix has one to change
    const edges = g.seo.edges.map((e) =>
      e.from_url === g.seo.homepage_url ? { ...e, is_generic_anchor: true } : e,
    );
    const given = deepFreeze({
      seo: { ...g.seo, edges },
      ai: {
        ...g.ai,
        // the homepage read at half, so the rendered-template fix has a share to raise
        readable: g.ai.readable.map((p) =>
          p.template_key === '/' ? { ...p, text_share: 0.5 } : p,
        ),
        quotable: { checks: { author_and_date: tally } },
      },
    });
    const before = structuredClone(given);
    const home = given.seo.homepage_url;
    const post = given.seo.pages.find((p) => p.url.includes('/blog/post-1'))!.url;
    const other = given.seo.pages.find((p) => p.url.includes('/blog/post-2'))!.url;
    const fixes = [
      { family: 'structure', record: { type: 'generic_anchor_text', key: `anchor:${home}` } },
      {
        family: 'rendered',
        record: {
          type: 'js_only_navigation',
          template_key: '/blog/{slug}',
          evidence: { pages: [{ url: post, js_only_count: 1, js_only_targets: [other] }] },
        },
      },
      { family: 'rendered', record: { type: 'client_rendered_template', template_key: '/' } },
      {
        family: 'content',
        record: { check: 'author_and_date', extent: { failing: 2 } },
      },
    ].map((f) => ({ ...f, record: { state: 'detected', fingerprint: 'f', ...f.record } }));
    const counted = new Set(['author_and_date'] as const);
    for (const f of fixes) {
      const after = applyFix(given, f as unknown as FixRecord, counted);
      expect(after, `${f.record.type ?? f.family} changed nothing`).not.toEqual(given);
    }
    expect(given).toEqual(before);
  });

  it('a check whose many fixes leave the graph as it was builds its structure once', () => {
    // the shape of the 2,000-page check that ran past the function limit: 1,431 canonical fixes
    const { inputs } = checks[0]!;
    const pages = inputs.seo.pages.filter((p) => p.status_code === 200);
    const records = pages.map(
      (p, i) =>
        ({
          type: 'canonical_mismatch',
          state: 'detected',
          fingerprint: `canonical-${i}`,
          key: `canonical:${p.url}`,
          affected_urls: [p.url],
        }) as unknown as Detection,
    );
    const fixes: FixRecord[] = records.map((record) => ({ family: 'structure', record }));
    const withCanonicals = deepFreeze({
      ...inputs,
      seo: { ...inputs.seo, detections: [...inputs.seo.detections, ...records] },
    });
    expect(fixes.length).toBeGreaterThan(5);

    const plain = counting();
    const kept = counting();
    const once = effectsOf(withCanonicals, fixes, COUNTED, keptWith(kept.compute));
    const each = effectsOf(withCanonicals, fixes, COUNTED, plainWith(plain.compute));
    expect(once).toEqual(each);
    // without it: the check, each fix alone, and each fix in the chain
    expect(plain.calls.n).toBeGreaterThanOrEqual(1 + 2 * fixes.length);
    expect(kept.calls.n).toBe(1);
  });
});
