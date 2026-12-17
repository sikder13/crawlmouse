/**
 * S-09: the first-finding regression cases the engine decides, each read from its fixture under
 * `fixtures/qa-regression/`. Cases 1, 2, 3 and 7 are here; cases 4, 5, 6 and 8 are decided by the
 * result view and live in `apps/web/__tests__/qa-regression/first-finding-cases.test.ts`.
 * `docs/qa/regression-cases.md` lists all eight and how to add a ninth.
 *
 * Each structure case builds the fixture's pages as a complete crawl with every fact read and sound
 * (self-canonical unless the fixture names a canonical, no redirect, distinct content), runs every
 * structure detector, and checks the records the fixture names.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { simhashAway, site, u, type PageSpec } from '../../../fixtures/v2/detectors/builders.js';
import {
  jsContentVerdict,
  type JsContentEvidence,
  type JsContentVerdict,
} from '../../analysis/js-content-verdict.js';
import { detectStructure, fingerprintKey, type StructureFixType } from '../detectors/index.js';

const CASES = new URL('../../../../../fixtures/qa-regression/', import.meta.url);
const load = <T>(name: string): T => JSON.parse(readFileSync(new URL(name, CASES), 'utf8')) as T;

interface StructureCase {
  case: number;
  name: string;
  pages: {
    path: string;
    links?: string[];
    /** A path; omitted, the page is its own canonical. */
    canonical?: string;
    /** [lang, path] pairs. */
    hreflang?: [string, string][];
  }[];
  expect: {
    /** [type, path, conditions]: the only detected records on the site. */
    detected: [StructureFixType, string, string[]][];
    /** [type, path]: records that must be present and not detected. */
    notDetected: [StructureFixType, string][];
  };
}

const BASE = '0f0f0f0f0f0f0f0f';

function siteOf(c: StructureCase) {
  return site(
    c.pages.map(
      (p, n): PageSpec => ({
        path: p.path,
        links: p.links ?? [],
        facts: {
          final_url: u(p.path),
          redirect: { hops: 0, loop: false },
          canonical: { href: u(p.canonical ?? p.path) },
          simhash: simhashAway(BASE, n * 8),
          ...(p.hreflang
            ? { hreflang: p.hreflang.map(([lang, to]) => ({ lang, href: u(to) })) }
            : {}),
        },
      }),
    ),
  );
}

function checkStructureCase(file: string) {
  const c = load<StructureCase>(file);
  const out = detectStructure(siteOf(c));
  const detected = out
    .filter((d) => d.state === 'detected')
    .map((d) => [d.key, [...d.conditions].sort()]);
  expect(detected).toEqual(
    c.expect.detected.map(([type, path, conditions]) => [
      fingerprintKey(type, u(path)),
      [...conditions].sort(),
    ]),
  );
  for (const [type, path] of c.expect.notDetected) {
    const key = fingerprintKey(type, u(path));
    expect(out.find((d) => d.key === key)?.state, key).toBe('not_detected');
  }
}

describe('first-finding regression cases (S-09), engine', () => {
  it('Case 1: an annual price selector is preserved', () => {
    checkStructureCase('annual-price-selector.json');
  });

  it('Case 2: added translations are tolerated', () => {
    checkStructureCase('added-translations.json');
  });

  it('Case 3: store variants are distinguished', () => {
    checkStructureCase('store-variants.json');
  });

  it('Case 7: missing app content is identified', () => {
    const c = load<{
      pages: { path: string; evidence: JsContentEvidence; expect: JsContentVerdict }[];
    }>('missing-app-content.json');
    expect(c.pages.length).toBeGreaterThan(0);
    for (const p of c.pages) expect(jsContentVerdict(p.evidence), p.path).toEqual(p.expect);
    // The app's own pages are identified; the word-count gap and the timed-out render are not.
    expect(
      c.pages.filter((p) => jsContentVerdict(p.evidence).recommend).map((p) => p.path),
    ).toEqual(['/app', '/app/projects']);
  });
});
