/**
 * S-09: the first-finding regression cases the result view decides, each read from its fixture under
 * `fixtures/qa-regression/`. Cases 4, 5, 6 and 8 are here; cases 1, 2, 3 and 7 are decided by the
 * engine and live in `packages/engine/src/v2/qa-regression/first-finding-cases.test.ts`.
 * `docs/qa/regression-cases.md` lists all eight and how to add a ninth.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { CoverageAccounting, RefusalTrigger } from '@crawlmouse/types';
import { FixSchema, type Check, type Fix, type FixtureDataset } from '@crawlmouse/types/v2';
import { refusalCopy } from '../../lib/refusal-copy';
import { pagesReadSentence } from '../../lib/v2/sentences';
import { FIXTURE_NAMES, findCheck, fixture, type FixtureName } from '../../lib/v2/fixtures';
import { CHECKS } from '../../lib/v2/recordings';
import { NOTHING_MATERIAL, type ReviewReason } from '../../lib/v2/view/fix-triage';
import { resultView, sampledCoverage } from '../../lib/v2/view/result';

const CASES = new URL('../../../../fixtures/qa-regression/', import.meta.url);
const load = <T>(name: string): T => JSON.parse(readFileSync(new URL(name, CASES), 'utf8')) as T;

const NO_MAP = { nodes: [], positions: {} };
const CLEAN = CHECKS.cleanFirstAudit;

/** The Result view of the clean site's first audit after `edit`. */
function cleanView(edit: (c: Check, d: FixtureDataset) => void = () => {}) {
  const d = structuredClone(fixture('clean-site'));
  const check = findCheck(d, CLEAN);
  edit(check, d);
  return { v: resultView(d, CLEAN, { map: NO_MAP }), d, check };
}

interface FixSpec {
  key: string;
  title: string;
  type?: Fix['type'];
  section?: Fix['section'];
  recommendation_class: Fix['recommendation_class'];
  confidence: Fix['confidence'];
  last_state?: Fix['last_state'];
  /** `null`: no steps written. Omitted, the base fix's packet. */
  packet?: null;
  effort?: null;
  affected_pages: number;
  effect: { technical_seo: number; ai_readability: number };
}

/** A packeted fix from the bad site: the base each fixture fix edits. */
const PACKETED = fixture('bad-site').fixes.find((f) => f.packet !== null)!;

function fixOf(spec: FixSpec, n: number, check: Check): Fix {
  return FixSchema.parse({
    ...structuredClone(PACKETED),
    id: `f0000000-0000-4000-8000-${String(700 + n).padStart(12, '0')}`,
    fingerprint: `0f1e00000000${String(700 + n).padStart(4, '0')}`,
    number: 700 + n,
    site_id: check.site_id,
    last_measured_check_id: check.id,
    first_seen_check_id: check.id,
    title: spec.title,
    ...(spec.type ? { type: spec.type } : {}),
    ...(spec.section ? { section: spec.section } : {}),
    recommendation_class: spec.recommendation_class,
    confidence: spec.confidence,
    status: 'open',
    last_state: spec.last_state ?? 'detected',
    gone: null,
    // The engine's rank is the fixture's order, so a ranking that trusted it would put the fixture's
    // first finding first.
    rank: n + 1,
    affected_pages: spec.affected_pages,
    effort: spec.effort === null ? null : { kind: 'minutes', minutes: 20 },
    ...(spec.packet === null ? { packet: null, before_after: [] } : {}),
    effect: {
      technical_seo: spec.effect.technical_seo,
      technical_seo_pending_on: [],
      ai_readability: spec.effect.ai_readability,
      ai_readability_pending_on: [],
      absorbed_by: null,
      estimate: true,
    },
  });
}

describe('first-finding regression cases (S-09), result view', () => {
  it('Case 4: a real blog issue ranks first', () => {
    const c = load<{
      fixes: FixSpec[];
      expect: {
        first: string;
        fixNow: string[];
        opportunities: string[];
        needsReview: Record<string, ReviewReason[]>;
      };
    }>('real-blog-issue.json');
    const idOf = new Map<string, string>();
    const keyOf = new Map<string, string>();
    const { v } = cleanView((check, d) => {
      c.fixes.forEach((spec, n) => {
        const f = fixOf(spec, n, check);
        idOf.set(spec.key, f.id);
        keyOf.set(f.id, spec.key);
        d.fixes.push(f);
      });
    });
    const keys = (ids: readonly string[]) => ids.map((id) => keyOf.get(id));
    expect(keys(v.triage.fixNow)).toEqual(c.expect.fixNow);
    expect(keys(v.triage.opportunities)).toEqual(c.expect.opportunities);
    expect(
      Object.fromEntries(v.triage.needsReview.map((r) => [keyOf.get(r.id), r.reasons])),
    ).toEqual(c.expect.needsReview);
    // The first card is the real issue, ahead of findings larger on paper.
    const first = c.fixes.find((f) => f.key === c.expect.first)!;
    if (v.first.kind !== 'fix') throw new Error(`got ${v.first.kind}`);
    expect(v.first.title).toBe(first.title);
    const larger = c.fixes.filter(
      (f) =>
        f.effect.technical_seo + f.effect.ai_readability >
        first.effect.technical_seo + first.effect.ai_readability,
    );
    expect(larger.length).toBeGreaterThan(0);
    for (const f of larger) expect(v.triage.fixNow).not.toContain(idOf.get(f.key));
  });

  it('Case 5: a healthy SaaS site is accepted with zero fixes', () => {
    const c = load<{ expect: { fixes: number; first: { kind: string; title: string } } }>(
      'healthy-saas.json',
    );
    const { v, d, check } = cleanView();
    expect(d.fixes.filter((f) => f.site_id === check.site_id)).toHaveLength(c.expect.fixes);
    expect(v.fixes).toBeNull();
    expect(v.triage).toEqual({ fixNow: [], needsReview: [], opportunities: [] });
    expect(v.first.kind).toBe(c.expect.first.kind);
    expect(v.first.title).toBe(c.expect.first.title);
    expect(c.expect.first.title).toBe(`${NOTHING_MATERIAL}.`);
  });

  it('Case 6: a tiny sample is explained', () => {
    type Side = { triggers: RefusalTrigger[]; coverage: CoverageAccounting };
    const c = load<{
      complete: Side;
      cutShort: Side;
      expect: {
        complete: { headline: string; opening: string; floor: string };
        cutShort: { headline: string; sentence: string };
      };
    }>('tiny-sample.json');
    const complete = refusalCopy(c.complete);
    expect(complete.headline).toBe(c.expect.complete.headline);
    expect(complete.body[0]).toBe(c.expect.complete.opening);
    expect(complete.body.join(' ')).toContain(c.expect.complete.floor);
    // The same counts from a crawl cut short: the crawl fell short, the site is not called small.
    const cut = refusalCopy(c.cutShort);
    expect(cut.headline).toBe(c.expect.cutShort.headline);
    expect(cut.body).toEqual([c.expect.cutShort.sentence]);
    expect(cut.body.join(' ')).not.toContain('whole site');
  });

  it('Case 8: partial coverage is labelled', () => {
    const c = load<{
      extraDiscovered: number;
      stopped: { at_cap: boolean; time_ran_out: boolean; site_stopped: boolean };
      expect: { crawledLine: string; capCause: string };
    }>('partial-coverage.json');
    const { v, check } = cleanView((check) => {
      const cov = check.coverage!;
      cov.pages_discovered += c.extraDiscovered;
      cov.stopped = { page_cap: cov.pages_crawled, ...c.stopped };
    });
    const cov = check.coverage!;
    const fill = (s: string) =>
      s
        .replace('{crawled}', String(cov.pages_crawled))
        .replace('{found}', String(cov.pages_discovered))
        .replace('{cap}', String(cov.stopped!.page_cap));
    expect(v.crawledLine.startsWith(fill(c.expect.crawledLine))).toBe(true);
    expect(v.crawledLine).not.toMatch(/^All /);
    expect(pagesReadSentence(check)).toContain(fill(c.expect.capCause));
  });

  it('every finished or partial check states its sample size and coverage in the result data', () => {
    let checked = 0;
    for (const name of FIXTURE_NAMES as readonly FixtureName[]) {
      const d = fixture(name);
      for (const check of d.checks) {
        if (check.status !== 'finished' && check.status !== 'partial') continue;
        const cov = check.coverage;
        expect(cov, `${name} ${check.id}`).not.toBeNull();
        expect(cov!.pages_sampled).toBeLessThanOrEqual(cov!.sample_strategy.max_pages);
        expect(cov!.pages_crawled).toBeLessThanOrEqual(cov!.pages_discovered);
        const shown = sampledCoverage(d, check);
        expect(shown.tested).toBe(cov!.pages_sampled);
        expect(shown.total).toBe(cov!.pages_discovered);
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThan(0);
  });
});
