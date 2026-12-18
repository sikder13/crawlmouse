/**
 * The Pro Reports page as rendered: the design's order, and (CTO note 128) that every link and
 * form goes somewhere the app answers, in each headline situation the data supports.
 */
import { JSDOM } from 'jsdom';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { fixture } from '../../../../lib/v2/fixtures';
import { proReportsView } from '../../../../lib/v2/view/reports-pro';
import { expectEveryLinkAndFormAnswers } from '../../../../lib/v2/view/test-support/served-route';
import { ReportsProScreen } from './ReportsProScreen';

const ACCOUNT = 'a0000000-0000-4000-8000-000000000001';
const bad = fixture('bad-site');
type Data = Parameters<typeof proReportsView>[0];

function doc(d: Data, now: string) {
  const data = proReportsView(d, { accountId: ACCOUNT, now }, {}, '/reports');
  return new JSDOM(renderToStaticMarkup(<ReportsProScreen data={data} />)).window.document;
}

function noSiteYet(): Data {
  const d = structuredClone(bad);
  d.accounts[0]!.state_history[0]!.since = '2026-10-25T02:30:00Z';
  d.seats[0]!.accepted_at = '2026-10-25T02:30:00Z';
  return d;
}

describe('ReportsProScreen', () => {
  it('draws the headline, reports made, proof cards, public links and make, in that order', () => {
    const d = doc(bad, '2026-10-30T13:00:00Z');
    expect(d.querySelector('[data-v2-situation]')?.getAttribute('data-v2-situation')).toBe('made');
    const sections = [...d.querySelectorAll('section[aria-label]')].map((s) =>
      s.getAttribute('aria-label'),
    );
    expect(sections).toEqual(['Reports made', 'Proof cards', 'Public links', 'Make a report']);
  });

  for (const [situation, data, now] of [
    ['made', bad, '2026-10-30T13:00:00Z'],
    ['proof', bad, '2026-10-31T12:00:00Z'],
    ['empty', noSiteYet(), '2026-10-25T02:31:00Z'],
  ] as const) {
    it(`sends every link and form somewhere that answers: ${situation}`, () => {
      const d = doc(data, now);
      expect(d.querySelector('[data-v2-situation]')?.getAttribute('data-v2-situation')).toBe(
        situation,
      );
      // Rule 3: one accent on the page, hidden parts included (the visual harness counts those).
      expect(d.querySelectorAll('[data-v2-primary]').length).toBeLessThanOrEqual(1);
      expectEveryLinkAndFormAnswers(d);
    });
  }

  it('with nothing made, links Reports made to the Make a report card, one click away (U-1)', () => {
    const d = doc({ ...structuredClone(bad), reports: [] }, '2026-10-30T13:00:00Z');
    const made = d.querySelector('section[aria-label="Reports made"]')!;
    const next = [...made.querySelectorAll('a')].find((a) => a.textContent === 'Make a report');
    expect(next?.getAttribute('href')).toBe('#make-report');
    expect(d.getElementById('make-report')?.getAttribute('aria-label')).toBe('Make a report');
    expectEveryLinkAndFormAnswers(d);
  });
});
