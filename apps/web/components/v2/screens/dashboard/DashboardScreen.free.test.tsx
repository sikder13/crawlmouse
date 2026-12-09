/**
 * The Free dashboard's body on screen (d1 v2-dashboard-free.html): one h1, the headline card's
 * actions with one primary, the facts, the sites, the fixes with their links or Pro tags, what Pro
 * adds and Free's limits; and none of the paid dashboard's panels.
 */
import { JSDOM } from 'jsdom';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DashboardScreen } from './DashboardScreen';
import {
  freeBackDataset,
  freeBackViewer,
  freeFirstViewer,
} from '../../../../app/(v2-preview)/v2-preview/_preview/accounts';
import { dashboardView } from '../../../../lib/v2/view/dashboard';
import { fixture } from '../../../../lib/v2/fixtures';

const render = (data: ReturnType<typeof dashboardView>) =>
  new JSDOM(renderToStaticMarkup(<DashboardScreen data={data} />)).window.document;
const backData = () => dashboardView(freeBackDataset(), freeBackViewer());
const firstData = () => dashboardView(fixture('bad-site'), freeFirstViewer());
const main = (doc: Document) => doc.querySelector('[data-v2-free]')!;

describe.each([
  ['back on Free', backData],
  ['first check done', firstData],
])('the Free dashboard, %s', (_, data) => {
  it('has one h1, the headline', () => {
    const doc = render(data());
    const h1s = [...doc.querySelectorAll('h1')];
    expect(h1s.map((h) => h.textContent)).toEqual([data().free!.head.title]);
  });

  it('draws one primary action in the body: the first fix', () => {
    const doc = render(data());
    const primaries = [...main(doc).querySelectorAll('[data-v2-primary]')];
    expect(primaries.map((p) => p.textContent)).toEqual([data().free!.head.actions[0]!.label]);
    expect(primaries[0]!.getAttribute('href')).toBe(data().free!.head.actions[0]!.href);
  });

  it('links each fix Free opens, and tags the others Pro with no link', () => {
    const doc = render(data());
    const rows = [...main(doc).querySelectorAll('[data-v2-free-fix]')];
    const view = data().free!.fixes!.rows;
    expect(rows.length).toBe(view.length);
    rows.forEach((row, i) => {
      const link = row.querySelector('a');
      if (view[i]!.open) expect(link!.getAttribute('href')).toBe(view[i]!.open!.href);
      else {
        expect(link).toBeNull();
        expect(row.querySelector('[data-v2-pro-tag]')!.textContent).toBe('Pro');
      }
    });
  });

  it('shows what Pro adds, with its action to Plan & billing', () => {
    const doc = render(data());
    const card = main(doc).querySelector('[data-v2-free-pro]')!;
    expect(card.querySelector('h2')!.textContent).toBe('What Pro adds');
    expect(card.querySelector('a')!.getAttribute('href')).toBe('/settings/plan');
  });

  it("states Free's four limits", () => {
    const doc = render(data());
    expect(main(doc).querySelectorAll('[data-v2-free-limit]').length).toBe(4);
  });

  it("draws none of the paid dashboard's panels", () => {
    const doc = render(data());
    expect(doc.querySelector('[data-v2-health-value]')).toBeNull();
    expect(doc.body.textContent).not.toContain('What changed, by site');
    expect(doc.body.textContent).not.toContain('Crawler access now');
  });
});

describe('the Free sites table', () => {
  it('names each paused site as paused on Free, its next check with Pro', () => {
    const doc = render(backData());
    const rows = [...main(doc).querySelectorAll('[data-v2-free-sites] tbody tr')];
    expect(rows.length).toBe(backData().free!.sites.length);
    const paused = rows.filter((r) => r.textContent!.includes('Paused on Free'));
    expect(paused.length).toBe(backData().free!.sites.filter((s) => s.paused).length);
    expect(paused.every((r) => r.textContent!.includes('With Pro'))).toBe(true);
  });
});
