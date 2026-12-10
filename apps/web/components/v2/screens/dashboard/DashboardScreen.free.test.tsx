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
  freePausedDataset,
  freeProvenDataset,
  freeProvenViewer,
  freeRechecksViewer,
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

describe('Free screens 3 and 4 (re-checks used, a second site paused)', () => {
  const pausedData = () => dashboardView(freePausedDataset(), freeBackViewer());
  const rechecksData = () => dashboardView(fixture('bad-site'), freeRechecksViewer());

  it('links Remove this site to the kept site’s settings, with Keep Pro the one primary', () => {
    const doc = render(pausedData());
    expect(doc.querySelector('h1')!.textContent).toBe(
      'Free checks one site, so nahltech.com is paused.',
    );
    const remove = [...main(doc).querySelectorAll('a')].find(
      (a) => a.textContent === 'Remove this site',
    )!;
    expect(remove.getAttribute('href')).toBe(
      '/sites/50000000-0000-4000-8000-000000000001#settings',
    );
    const primaries = [...main(doc).querySelectorAll('[data-v2-primary]')];
    expect(primaries.map((p) => p.textContent?.replace(' in the summary', ''))).toEqual([
      'Keep Pro, $19 a month',
    ]);
  });

  it('lists the counted re-checks and when the next is free, with no fix to open in the head', () => {
    const doc = render(rechecksData());
    const text = main(doc).textContent!;
    for (const t of ['Re-checks, last 24 hours', 'a fix re-check', 'run by you', 'Next']) {
      expect(text).toContain(t);
    }
    const head = doc.querySelector('h1')!.closest('section, div')!;
    expect([...head.querySelectorAll('a')].some((a) => /^Open Fix/.test(a.textContent!))).toBe(
      false,
    );
  });
});

describe('Free screen 2 (a fix proven)', () => {
  it('draws Open the proof as the one primary, linked to the proof card', () => {
    const data = dashboardView(freeProvenDataset(), freeProvenViewer());
    const doc = render(data);
    const primaries = [...main(doc).querySelectorAll('[data-v2-primary]')];
    expect(primaries.map((p) => p.textContent)).toEqual(['Open the proof']);
    expect(primaries[0]!.getAttribute('href')).toBe(data.free!.head.actions[0]!.href);
    expect(main(doc).textContent).toContain('Fix 1 · before and after');
  });
});

describe('the facts list holds only its dt/dd groups (axe definition-list)', () => {
  it('the title sits outside the <dl>; each child of the <dl> is a div of one dt and one dd', () => {
    const doc = render(backData());
    const dl = doc.querySelector('dl[aria-label]')!;
    expect(dl).not.toBeNull();
    for (const c of Array.from(dl.children)) {
      expect(c.tagName).toBe('DIV');
      expect(Array.from(c.children).map((x) => x.tagName)).toEqual(['DT', 'DD']);
    }
  });
});
