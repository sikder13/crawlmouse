import { describe, expect, it } from 'vitest';
import { FIXTURE_NAMES } from '../../fixtures';
import { SEGMENT_KEYS, SEGMENTS, segmentFrame, type SegmentKey } from './frame';
import { asFirstSeen, edited } from './test-helpers';

const hrefs = {
  overview: '/overview',
  segment: (k: SegmentKey) => `/seg/${k}`,
};

describe('segmentFrame', () => {
  it('lists the overview, the seven sections and the link map as tabs, in the approved file’s order, marking the current one', () => {
    const { d, id } = edited('bad-site');
    const f = segmentFrame(d, id, 'structure', { asFirstSeen: true, hrefs });
    expect(f.tabs.map((t) => t.label)).toEqual([
      'Overview',
      'Crawler access',
      'Without JavaScript',
      'Structure',
      'Links and pages',
      'Content',
      'Signals',
      'Changes',
      'Link map',
    ]);
    expect(f.tabs.filter((t) => t.current).map((t) => t.href)).toEqual(['/seg/structure']);
    expect(f.tabs[0]!.href).toBe('/overview');
    // The link map's tab opens every page (hrefs.map.all), and "#" where a page passes no map route.
    const mapped = segmentFrame(d, id, 'structure', {
      asFirstSeen: true,
      hrefs: { ...hrefs, map: { hubs: '/map/hubs', all: '/map/all' } },
    });
    expect(mapped.tabs.at(-1)).toEqual({ label: 'Link map', href: '/map/all', current: false });
    expect(segmentFrame(d, id, 'structure', { asFirstSeen: true }).tabs.at(-1)!.href).toBe('#');
  });

  it('dates the head’s meta line from the check’s finish', () => {
    const { d, id } = edited('bad-site');
    expect(segmentFrame(d, id, 'access', { asFirstSeen: true, hrefs }).auditOf).toMatch(
      /^Audit of \d{1,2} [A-Z][a-z]{2} \d{4}, \d{2}:\d{2} UTC$/,
    );
  });

  it('names the neighbours as the locked pages do, each next one with its own figure from the check', () => {
    const { d, id } = edited('bad-site');
    const links = (k: SegmentKey) => {
      const f = segmentFrame(d, id, k, { asFirstSeen: true, hrefs });
      return [f.back.label, f.next.label];
    };
    expect(links('access')).toEqual([
      'Back to overview',
      'Next: Readable without JavaScript · 31%',
    ]);
    expect(links('nojs')).toEqual(['Back: Crawler access', 'Next: Site structure · 74']);
    expect(links('structure')).toEqual([
      'Back: Without JavaScript',
      'Next: Links and pages · no 404 or 410',
    ]);
    expect(links('links')).toEqual([
      'Back: Site structure',
      'Next: Content an answer engine can quote · 58',
    ]);
    expect(links('content')).toEqual([
      'Back: Links and pages',
      'Next: Agent-readiness signals · 2 of 7',
    ]);
    expect(links('signals')).toEqual(['Back: Content', 'Next: Changes']);
    expect(links('changes')).toEqual(['Back: Signals', 'Back to overview']);
  });

  it('reads the next figure from the check, not from the copy', () => {
    const { d, id } = edited('bad-site', (c) => {
      c.without_js!.site_text_share = 0.42;
      c.content!.score = 61;
    });
    expect(segmentFrame(d, id, 'access', { asFirstSeen: true, hrefs }).next.label).toBe(
      'Next: Readable without JavaScript · 42%',
    );
    expect(segmentFrame(d, id, 'links', { asFirstSeen: true, hrefs }).next.label).toBe(
      'Next: Content an answer engine can quote · 61',
    );
  });

  it('says "not scored yet" for a Content section with no score, rather than a number', () => {
    const { d, id } = edited('bad-site', (c) => {
      c.content = { ...c.content!, score: null, score_withheld: 'no_check_counted' };
    });
    expect(segmentFrame(d, id, 'links', { asFirstSeen: true, hrefs }).next.label).toBe(
      'Next: Content an answer engine can quote · not scored yet',
    );
  });

  it('drops the figure when the next section was not measured, rather than inventing one', () => {
    const { d, id } = edited('challenged-site');
    expect(segmentFrame(d, id, 'links', { hrefs }).next.label).toBe(
      'Next: Content an answer engine can quote · not measured',
    );
  });

  it('says how long an unkept audit is kept, and nothing once an account keeps it', () => {
    for (const name of FIXTURE_NAMES) {
      const { d, id } = edited(name);
      const f = segmentFrame(d, id, 'access', { asFirstSeen: asFirstSeen(name), hrefs });
      if (name === 'challenged-site') expect(f.keptUntil).toBeNull();
      else expect(f.keptUntil).toMatch(/^\d{1,2} [A-Z][a-z]{2}, \d\d:\d\d UTC$/);
    }
    const { d, id } = edited('bad-site');
    expect(segmentFrame(d, id, 'access', { asFirstSeen: true, hrefs }).keptUntil).toBe(
      '26 Oct, 02:34 UTC',
    );
  });

  it('gives the Links and pages tab its figure: the pill of its door, scoped to the pages checked', () => {
    const { d, id } = edited('built-site');
    // Counted here from the fixture's rows, apart from the code under test.
    const gone = d.page_results.filter(
      (p) => p.check_id === id && (p.status_code === 404 || p.status_code === 410),
    ).length;
    expect(gone).toBe(1);
    expect(segmentFrame(d, id, 'structure', { hrefs }).next.label).toBe(
      'Next: Links and pages · 1 missing page',
    );
    const clean = edited('clean-site');
    expect(segmentFrame(clean.d, clean.id, 'structure', { hrefs }).next.label).toBe(
      'Next: Links and pages · no 404 or 410',
    );
    const challenged = edited('challenged-site');
    expect(segmentFrame(challenged.d, challenged.id, 'structure', { hrefs }).next.label).toBe(
      'Next: Links and pages · not measured',
    );
  });

  it('has a title and a back name for every key', () => {
    for (const k of SEGMENT_KEYS) {
      expect(SEGMENTS[k].title.length).toBeGreaterThan(0);
      expect(SEGMENTS[k].backName.length).toBeGreaterThan(0);
    }
  });
});
