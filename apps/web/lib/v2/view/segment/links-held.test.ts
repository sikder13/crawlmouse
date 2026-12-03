/**
 * The count of pages whose links the record does not hold in full (e1 note 031), two ways: the
 * engine's, stored on the check when it is built (`coverage.links_not_all_held`), and the view's,
 * which a check stored before then is read with (`linksNotAllHeld`). They are one rule in two
 * modules, so they are held equal here: on every fixture, and generatively over URLs spelled every way
 * the engine's spelling folds (§10: vary what the matcher reads).
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { LinkEdge, PageResult } from '@crawlmouse/types/v2';
import { linksNotAllHeldCount } from '../../../../../../packages/engine/src/v2/build/links-held';
import { FIXTURE_NAMES, fixture } from '../../fixtures';
import { errorLinkTargets, linksFacts, linksNotAllHeld } from './links-facts';

type Page = Pick<
  PageResult,
  'url' | 'final_url' | 'status_code' | 'is_html' | 'links_read' | 'links_out'
>;
const view = (pages: Page[], edges: Pick<LinkEdge, 'from_url' | 'to_url'>[]) =>
  linksNotAllHeld(pages as PageResult[], edges as LinkEdge[]).length;

describe('links_not_all_held', () => {
  it('on every fixture check: the stored count is the engine’s and the view’s', () => {
    let checked = 0;
    for (const name of FIXTURE_NAMES) {
      const d = fixture(name);
      for (const c of d.checks.filter((x) => x.coverage !== null)) {
        const pages = d.page_results.filter((p) => p.check_id === c.id);
        const edges = d.link_edges.filter((e) => e.check_id === c.id);
        expect(c.coverage!.links_not_all_held, `${name} ${c.id}`).toBe(view(pages, edges));
        expect(linksNotAllHeldCount(pages, edges), `${name} ${c.id}`).toBe(view(pages, edges));
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(10);
    // And the fixtures are not all zero: a count above zero is compared too.
    expect(
      FIXTURE_NAMES.flatMap((n) => fixture(n).checks).some(
        (c) => (c.coverage?.links_not_all_held ?? 0) > 0,
      ),
    ).toBe(true);
  });

  it('the engine and the view agree over URLs spelled every way the engine folds', () => {
    // One page's address, in a spelling the engine folds to the same link end, or not.
    const spelling = fc.record({
      path: fc.constantFrom('/', '/a', '/a/', '/a//b', '/b?y=2&x=1', '/b?x=1&y=2', '/c#top'),
      host: fc.constantFrom('site.test', 'SITE.test', 'www.site.test'),
      scheme: fc.constantFrom('https', 'http'),
    });
    const url = (s: { path: string; host: string; scheme: string }) =>
      `${s.scheme}://${s.host}${s.path}`;
    const page = fc.record({
      at: spelling,
      final: fc.option(spelling, { nil: null }),
      status_code: fc.constantFrom(200, 200, 200, 301, 404),
      is_html: fc.boolean(),
      links_read: fc.boolean(),
      links_out: fc.nat({ max: 6 }),
    });
    fc.assert(
      fc.property(
        fc.array(page, { minLength: 1, maxLength: 8 }),
        fc.array(fc.tuple(spelling, spelling), { maxLength: 20 }),
        (ps, es) => {
          const pages: Page[] = ps.map((p) => ({
            url: url(p.at),
            final_url: p.final === null ? null : url(p.final),
            status_code: p.status_code,
            is_html: p.is_html,
            links_read: p.links_read,
            links_out: p.links_out,
          }));
          const edges = es.map(([f, t]) => ({ from_url: url(f), to_url: url(t) }));
          expect(linksNotAllHeldCount(pages, edges)).toBe(view(pages, edges));
        },
      ),
      { numRuns: 500 },
    );
  });

  it('the view reads the stored count, not the edges, when the check has one', () => {
    const d = structuredClone(fixture('bad-site'));
    const c = d.checks.find((x) => (x.coverage?.links_not_all_held ?? 0) > 0)!;
    const said = (n: number | null) => {
      c.coverage!.links_not_all_held = n;
      return linksFacts(d, c).body;
    };
    expect(said(3)).toContain('links of 3 pages are not all in this check’s record');
    expect(said(0)).not.toContain('are not all in this check’s record');
    // Not counted when stored: the edges decide, as before.
    const computed = view(
      d.page_results.filter((p) => p.check_id === c.id),
      d.link_edges.filter((e) => e.check_id === c.id),
    );
    expect(said(null)).toContain(`links of ${computed} pages are not all in this check’s record`);
  });
});

// Q1's gate on #259: nothing tested an error page recorded in a spelling the engine folds, so the
// spelled half of errorLinkTargets could go missing with every test green.
describe('errorLinkTargets: an error page recorded in another spelling', () => {
  it('lists the URL as recorded and as the engine spells a link end, so the edges into it are read', () => {
    const page = (url: string, status_code: number) =>
      ({
        ...fixture('built-site').page_results[0]!,
        url,
        final_url: null,
        status_code,
        redirect: null,
      }) as PageResult;
    const targets = errorLinkTargets([page('https://SITE.test/Gone/', 404)]);
    expect(targets).toContain('https://SITE.test/Gone/');
    // The worker stores a link's target in the engine's spelling: host in lower case, no end slash.
    expect(targets).toContain('https://site.test/Gone');
    expect(errorLinkTargets([page('https://site.test/ok', 200)])).toEqual([]);
  });
});
