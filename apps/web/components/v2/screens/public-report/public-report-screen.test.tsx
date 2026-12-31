/**
 * The shared report as rendered, on D2's public report (screens 1 to 3): the grade cards draw the
 * letter as dots with its name, a withheld grade draws no letter, the client card says Agency is not
 * on sale only while it is not, and the foot line says "Unlisted" only for an unlisted report.
 * What it cannot see: layout and colour, which the visual baselines hold.
 */
import { JSDOM } from 'jsdom';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { fixture } from '../../../../lib/v2/fixtures';
import { buildPublicSnapshot } from '../../../../lib/v2/reports/build-snapshot';
import { FIRST_AUDIT } from '../../../../lib/v2/view/segment/test-helpers';
import {
  clientOffer,
  publicReportView,
  type PublicReportView,
} from '../../../../lib/v2/view/public-report';
import { PublicReportScreen } from './PublicReportScreen';

const MINTED = '2026-11-12T18:00:00.000Z';
const viewOf = (name: keyof typeof FIRST_AUDIT, indexed = false) =>
  publicReportView(buildPublicSnapshot(fixture(name), FIRST_AUDIT[name], MINTED), {
    index: indexed,
  });

function render(view: PublicReportView, agencyOpen = false): Document {
  const html = renderToStaticMarkup(
    <PublicReportScreen view={view} offer={clientOffer({ billingOpen: true, agencyOpen })} />,
  );
  return new JSDOM(html).window.document;
}

const text = (el: Element | null) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
const main = (d: Document) => d.querySelector('[data-v2-public-report]')!;

describe('the shared report of the bad site', () => {
  const view = viewOf('bad-site');
  const d = render(view);

  it('names the host as the current crumb, and keeps the snapshot’s headline as the one h1', () => {
    expect(text(d.querySelector('nav[aria-label="Breadcrumb"] [aria-current="page"]'))).toBe(
      'example-outfitter.com',
    );
    expect([...d.querySelectorAll('h1')].map(text)).toEqual([view.headline]);
  });

  it('puts the meta line over the h1, item by item', () => {
    expect([...main(d).querySelectorAll('header ul li')].map(text)).toEqual(view.meta);
  });

  it('draws each letter as dots named by the letter, with its score out of 100', () => {
    const cards = [...main(d).querySelectorAll('[data-v2-grade-letter]')];
    expect(
      cards.map((c) => c.querySelector('svg[role="img"]')?.getAttribute('aria-label')),
    ).toEqual(['Grade B', 'Grade D']);
    expect(cards.map(text)).toEqual(['79 of 100', '41 of 100']);
  });

  it('lists every crawler as a row named by its user agent, with a label on each cell for a phone', () => {
    const rows = [...main(d).querySelectorAll('tbody tr')];
    expect(rows.map((r) => text(r.querySelector('th[scope="row"]')))).toEqual(
      view.crawlers.map((c) => c.ua),
    );
    for (const r of rows) {
      expect([...r.querySelectorAll('td')].map((td) => td.getAttribute('data-label'))).toEqual([
        'Result',
        'Text it can read',
        'Cause',
      ]);
    }
  });

  it('shows the fixes Free opens with rank, effort and effect, and no button to run an audit there', () => {
    const items = [...main(d).querySelectorAll('section[aria-labelledby="fixes"] ol li')];
    expect(items).toHaveLength(view.fixes!.rows.length);
    expect(text(items[0]!)).toContain(view.fixes!.rows[0]!.rank);
    for (const [i, f] of view.fixes!.rows.entries()) {
      if (f.effort) expect(text(items[i]!)).toContain(f.effort);
      expect(text(items[i]!)).toContain(f.points);
    }
    expect(text(main(d))).not.toContain('Run it yourself');
  });

  it('has one orange element: the own-site form’s button', () => {
    expect(main(d).querySelectorAll('[data-v2-button="primary"]')).toHaveLength(1);
    expect(text(d.querySelector('#own [data-v2-button="primary"]'))).toBe('Start the audit');
  });

  it('says it is unlisted, who shared it and when, and links the takedown page', () => {
    // S-13: the "Made with Crawlmouse" line is a direct <p> too; the foot is the one that names the sharer.
    const foot = main(d).querySelector(':scope > p[class*="foot"]')!;
    expect(text(foot)).toBe(
      `${view.sharedOn} Unlisted: search engines are told not to index this page. Report this page`,
    );
    expect(foot.querySelector('a')?.getAttribute('href')).toBe('/takedown');
  });

  it('names no unlisting on an indexed report', () => {
    expect(text(main(render(viewOf('bad-site', true))))).not.toContain('Unlisted');
  });
});

describe('the client card', () => {
  const card = (agencyOpen: boolean) =>
    text(render(viewOf('bad-site'), agencyOpen).querySelector('[aria-labelledby="client"]'));

  it('says Agency is not on sale and every report carries our name, while Agency is closed', () => {
    expect(card(false)).toContain(
      'White-label, under your own name and logo, is coming to Agency. Agency opens shortly and is not on sale yet; every report today carries the Crawlmouse name.',
    );
  });

  it('keeps only the first sentence once Agency is on sale', () => {
    expect(card(true)).toContain('is coming to Agency.');
    expect(card(true)).not.toContain('comes with');
    expect(card(true)).not.toContain('not on sale');
  });

  it('prices Pro from the plan data and leads to the pricing page', () => {
    const d = render(viewOf('bad-site'));
    const c = d.querySelector('[aria-labelledby="client"]')!;
    expect(text(c)).toContain(clientOffer({ billingOpen: true, agencyOpen: false }).proLine);
    expect(c.querySelector('a')?.getAttribute('href')).toBe('/pricing');
  });
});

describe('the other fixtures', () => {
  it('a withheld grade draws no letter and says why', () => {
    const d = render(viewOf('challenged-site'));
    const ai = d.querySelector('section[aria-label="AI readability"]')!;
    expect(ai.querySelector('svg[role="img"]')).toBeNull();
    expect(text(ai)).toContain('No letter given We do not grade what we could not measure.');
    expect(text(ai)).toContain('withheld');
  });

  it('a clean site has no fixes section', () => {
    expect(render(viewOf('clean-site')).querySelector('[aria-labelledby="fixes"]')).toBeNull();
  });
});
