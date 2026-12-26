/**
 * Issue #526 (UI-9): the "Open link map" control on the Structure tab, the site rows and the site
 * page, the CSV beside it, and what each says where there is no map to show.
 */
import { JSDOM } from 'jsdom';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ProDashboardScreen } from '../../components/v2/screens/dashboard-pro/ProDashboardScreen';
import { FreeBody } from '../../components/v2/screens/dashboard/FreeBody';
import { StructureScreen } from '../../components/v2/screens/segment/StructureScreen';
import { FirstCheckScreen } from '../../components/v2/screens/site/FirstCheckScreen';
import { SiteScreen } from '../../components/v2/screens/site/SiteScreen';
import { shellPreview, sitePreview } from '../../app/(v2-preview)/v2-preview/_preview/accounts';
import { SEGMENT_PREVIEWS } from '../../app/(v2-preview)/v2-preview/_preview/segments';
import { fixture } from '../../lib/v2/fixtures';
import { CHECKS } from '../../lib/v2/recordings';
import { auditHrefs } from '../../lib/v2/view/audit-hrefs';
import { dashboardView } from '../../lib/v2/view/dashboard';
import { proDashboardView } from '../../lib/v2/view/dashboard-pro';
import { sitePage } from '../../lib/v2/view/site';
import { structureView } from '../../lib/v2/view/segment/structure';

const ACCOUNT = 'a0000000-0000-4000-8000-000000000001';
const LATEST = 'c0000000-0000-4000-8000-000000000006';
const bad = fixture('bad-site');
const viewer = { accountId: ACCOUNT, now: bad.as_of };

const doc = (el: ReactElement) => new JSDOM(renderToStaticMarkup(el)).window.document;
const openers = (root: ParentNode) =>
  [...root.querySelectorAll('a')].filter((a) => a.textContent!.startsWith('Open link map'));

/** bad-site with a site that has never been checked. */
function withNewSite() {
  const d = structuredClone(bad);
  d.sites.push({
    ...d.sites[3]!,
    id: '50000000-0000-4000-8000-0000000000e7',
    host: 'new.example',
  });
  return d;
}

/** The bad site's first audit, live addresses, with `drawing` stored. */
const structure = (
  drawing: Parameters<typeof structureView>[3],
  edit: (d: typeof bad) => void = () => {},
) => {
  const d = structuredClone(bad);
  edit(d);
  return structureView(
    d,
    CHECKS.badFirstAudit,
    { asFirstSeen: true, hrefs: auditHrefs(CHECKS.badFirstAudit) },
    drawing,
  );
};

describe('the Structure tab', () => {
  it('opens the map from its head card, and keeps the CSV control', () => {
    const page = doc(<StructureScreen data={SEGMENT_PREVIEWS.structure('bad-site')} />);
    const [open, ...more] = openers(page);
    expect(open!.getAttribute('href')).toBe('/v2-preview/screens/map');
    expect(more).toEqual([]);
    expect(page.body.textContent).toContain('Export CSV with Pro');
    expect(page.querySelector('[data-v2-no-map]')).toBeNull();
  });

  it('links a real audit to its own map', () => {
    expect(structure(null).openMap).toEqual({
      label: 'Open link map',
      href: `/audit/${CHECKS.badFirstAudit}/map`,
    });
  });

  it('with no drawing stored, says so and still opens the map', () => {
    const page = doc(<StructureScreen data={structure(null)} />);
    expect(openers(page)).toHaveLength(1);
    expect(page.querySelector('[data-v2-no-map]')!.textContent).toBe(
      'Link mapNo drawing was stored with this audit. The link map is laid out when you open it.',
    );
  });

  it('with no page to draw, says why and offers nothing to open', () => {
    const page = doc(<StructureScreen data={structure({ nodes: [], positions: {} })} />);
    expect(openers(page)).toEqual([]);
    expect(page.querySelector('[data-v2-no-map]')!.textContent).toContain(
      'so there is no link map to draw.',
    );
  });

  it('with no page served, says why and offers nothing to open', () => {
    const refused = structure(null, (d) => {
      for (const p of d.page_results) p.status_code = 403;
    });
    const page = doc(<StructureScreen data={refused} />);
    expect(openers(page)).toEqual([]);
    expect(page.querySelector('[data-v2-no-map]')!.textContent).toContain(
      'No page was served, so there is no link map.',
    );
  });
});

describe('the site row', () => {
  it('on Pro: opens the map of the site’s latest result, or says there is none yet', () => {
    const page = doc(<ProDashboardScreen data={proDashboardView(withNewSite(), viewer)} />);
    const rows = [...page.querySelectorAll('[data-v2-row-map]')];
    expect(rows).toHaveLength(6);
    const first = openers(rows[0]!)[0]!;
    expect(first.getAttribute('href')).toBe(`/audit/${LATEST}/map`);
    expect(first.textContent).toBe('Open link map for example-outfitter.com');
    expect(rows.filter((r) => openers(r).length === 0).map((r) => r.textContent)).toEqual([
      'No link map until a check finishes',
    ]);
  });

  it('on Free: the same control', () => {
    const d = structuredClone(bad);
    d.accounts[0]!.state = 'free';
    d.accounts[0]!.state_history.push({ state: 'free', since: '2026-10-29T00:00:00Z' });
    const free = dashboardView(d, viewer).free!;
    const page = doc(<FreeBody free={free} />);
    expect(openers(page)[0]!.getAttribute('href')).toBe(`/audit/${LATEST}/map`);
    expect(page.querySelectorAll('[data-v2-row-map]')).toHaveLength(free.sites.length);
  });
});

describe('the site page', () => {
  it('opens the latest result’s map, and keeps the CSV export', () => {
    const data = sitePreview('home');
    const page = doc(<SiteScreen data={data} shell={shellPreview('home')} />);
    expect(openers(page).map((a) => a.getAttribute('href'))).toEqual([`/audit/${LATEST}/map`]);
    const csv = data.grades.actions.find((a) => a.label === 'Export')!;
    expect(csv.fields).toMatchObject({ kind: 'raw_export', format: 'csv' });
  });

  it('says there is no link map before the first result', () => {
    const view = sitePage(withNewSite(), viewer, '50000000-0000-4000-8000-0000000000e7');
    if (view.kind !== 'first_check') throw new Error(`expected a first check, got ${view.kind}`);
    const page = doc(<FirstCheckScreen data={view.first} />);
    expect(page.body.textContent).toContain('No link map until a check finishes.');
    expect(openers(page)).toEqual([]);
  });
});
