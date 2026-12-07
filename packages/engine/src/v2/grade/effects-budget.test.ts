/**
 * The fix effects' regression budget (note 086 item 7). A generated site the size of the 2,000-page
 * check that ran past the function limit on staging (cc39c3dd: 2,000 pages, 65,313 edges, 1,493 fixes,
 * 1,431 of them canonical): 2,000 pages, a site-wide menu of 32 links on every page, a canonical fix
 * on every page, a content fix, and an orphan whose fixes (orphan, deep page) change the graph. Both effect passes run, as at an
 * AI-letter grade version, over one Regrades, as gradeAssembled runs them.
 *
 * Before structureOf was kept per graph, each fix rebuilt the link structure two or three times; the
 * build of cc39c3dd's own batches at 2.0.0 took 860 s that way, and 7.5 s with the structures kept. The bound here is the number of structures built, which does
 * not vary with the machine, and a time bound well above what the kept path takes and well below
 * what the unkept one does.
 */
import { describe, expect, it } from 'vitest';
import { blogSite } from '../../../fixtures/v2/grade/sites.js';
import { aiLetterFrom } from '../build/ai-letter.js';
import { effectsWith, fixRecordsOf } from '../build/ai-letter-effects.js';
import type { Detection } from '../detectors/types.js';
import { COUNTED, effectsOf, type FixRecord, type Regrades } from './effects.js';
import { gradeCheck } from './index.js';
import { structureOf, structureOnce, type StructureOf } from './technical-seo.js';

const PAGES = 2000;
const MENU = 32;
const ORPHANS = 1;
/** Posts without a question heading or quotable opening, which the content fixes are for. */
const UNANSWERED = 1500;
/**
 * Seconds the two passes may take. Measured 18 s on a laptop (7 Dec), with 8 structures built;
 * without the kept structures each regrade of the 2,003 fixes builds one, over 4,000 of them.
 */
const BUDGET_S = 120;
/** Structures each graph-changing fix may cost over both passes: alone and in the chain, twice. */
const PER_GRAPH_FIX = 4;
/** The fixes whose regrade changes the link graph (effects.ts `applyFix`); the rest reuse its structure. */
const GRAPH_FIXES = new Set([
  'orphan_pages',
  'deep_pages',
  'redirect_chain',
  'js_only_navigation',
  'generic_anchor_text',
]);

function largeCheck() {
  const menu = Array.from({ length: MENU }, (_, i) => `/blog/post-${i}`);
  const orphans = Array.from({ length: ORPHANS }, (_, i) => ({
    path: `/lost/${i}`,
    links: ['/'],
  }));
  const { input, access } = blogSite(PAGES - 1 - ORPHANS, UNANSWERED, {}, orphans, menu);
  const grades = gradeCheck(input);
  const detected = fixRecordsOf(grades, access, input.structure, []).filter(
    (f) => f.record.state === 'detected',
  );
  const canonicals: FixRecord[] = grades.inputs.seo.pages
    .filter((p) => p.status_code === 200)
    .map((p, i) => ({
      family: 'structure',
      record: {
        type: 'canonical_mismatch',
        state: 'detected',
        fingerprint: `canonical-${i}`,
        key: `canonical:${p.url}`,
        affected_urls: [p.url],
      } as unknown as Detection,
    }));
  const inputs = {
    ...grades.inputs,
    seo: {
      ...grades.inputs.seo,
      detections: [...grades.inputs.seo.detections, ...canonicals.map((f) => f.record)],
    },
  };
  return { inputs, fixes: [...detected, ...canonicals], detected };
}

describe('the fix effects on a 2,000-page check', () => {
  it(
    `build the check's structure and a few per fix that changes the graph, within ${BUDGET_S} s`,
    () => {
      const { inputs, fixes, detected } = largeCheck();
      // the shape is what the bounds are about: if the generator drifts, say so here
      expect(inputs.seo.pages.length).toBe(PAGES);
      expect(inputs.seo.edges.length).toBeGreaterThanOrEqual(PAGES * MENU);
      expect(fixes.length).toBeGreaterThanOrEqual(PAGES);
      const types = new Set(detected.map((f) => f.record.type ?? f.family));
      expect(types).toContain('orphan_pages');
      expect(detected.some((f) => f.family === 'content')).toBe(true);

      const changing = detected.filter((f) => GRAPH_FIXES.has(f.record.type ?? '')).length;
      expect(changing).toBeGreaterThanOrEqual(2);
      const allowed = 1 + PER_GRAPH_FIX * changing;
      let built = 0;
      // The passes are synchronous, so a timeout cannot end them: the structure past the budget
      // throws, and an unkept run is red in seconds instead of running for hours.
      const compute: StructureOf = (i) => {
        if (++built > allowed)
          throw new Error(`structure ${built} built, over the ${allowed} allowed`);
        return structureOf(i);
      };
      const regrades: Regrades = { structureFor: structureOnce(compute), applied: new WeakMap() };
      const started = performance.now();
      effectsOf(inputs, fixes, COUNTED, regrades);
      effectsWith(inputs, fixes, aiLetterFrom, COUNTED, regrades);
      const seconds = (performance.now() - started) / 1000;
      expect(built).toBeGreaterThanOrEqual(1);
      expect(built).toBeLessThanOrEqual(allowed);
      expect(seconds).toBeLessThan(BUDGET_S);
    },
    { timeout: 2 * BUDGET_S * 1000 },
  );
});
