/** Issue #588: which queued checks the dashboard and the site page show a place in line for. */
import { describe, expect, it } from 'vitest';
import { dashboardView } from './dashboard';
import { proDashboardView } from './dashboard-pro';
import {
  AGAIN,
  FIRST,
  LINE_ACCOUNT,
  LINE_NOW,
  lineDataset,
  placesOf,
} from './in-line-test-support';
import { sitePage } from './site';

const viewer = { accountId: LINE_ACCOUNT, now: LINE_NOW };
const pro = (places?: ReadonlyMap<string, number>, d = lineDataset()) =>
  proDashboardView(d, viewer, undefined, undefined, places);
const paid = (places?: ReadonlyMap<string, number>) =>
  dashboardView(lineDataset(), viewer, undefined, undefined, undefined, places);

describe.each([
  ['the Pro dashboard', pro],
  ['the Agency dashboard', paid],
])('%s', (_name, view) => {
  it('lists the checks in line, the next to start first, a re-check told from a first check', () => {
    expect(view(placesOf(5, 2)).inLine).toEqual([
      { siteId: FIRST.id, checkId: FIRST.checkId, host: FIRST.host, recheck: false, place: 2 },
      { siteId: AGAIN.id, checkId: AGAIN.checkId, host: AGAIN.host, recheck: true, place: 5 },
    ]);
  });

  it('gives each row its own check’s place, and none to a site in no line', () => {
    const rows = view(placesOf(3)).sites!.rows;
    const place = (host: string) => rows.find((r) => r.host === host)!.inLine?.place;
    expect([place(AGAIN.host), place(FIRST.host)]).toEqual([3, undefined]);
  });

  it('shows none when no place was read', () => {
    expect(view().inLine).toEqual([]);
    expect(view().sites!.rows.every((r) => r.inLine === null)).toBe(true);
  });
});

describe('the Pro dashboard’s headline', () => {
  it('is the next to start, with the site named', () => {
    const { headline } = pro(placesOf(2, 4));
    expect(headline).toMatchObject({
      situation: 'inline',
      title: `Your re-check of ${AGAIN.host} is number 2 in line.`,
      lead: 'It starts by itself when a place opens.',
      actions: [{ label: 'Open the site', href: `/sites/${AGAIN.id}`, primary: true }],
    });
    expect(pro(placesOf(1)).headline).toMatchObject({
      title: 'Next in line.',
      lead: 'It starts as soon as a running audit finishes.',
      meta: expect.stringContaining(AGAIN.host),
    });
  });

  it('is a failed payment before it; the row keeps the place', () => {
    const d = lineDataset();
    const since = new Date(Date.parse(LINE_NOW) - 3_600_000).toISOString();
    const accounts = d.accounts.map((a) =>
      a.id === LINE_ACCOUNT
        ? {
            ...a,
            state: 'past_due' as const,
            state_history: [...a.state_history, { state: 'past_due' as const, since }],
          }
        : a,
    );
    const view = pro(placesOf(2), { ...d, accounts });
    expect(view.headline.situation).toBe('payfail');
    expect(view.sites.rows.find((r) => r.host === AGAIN.host)!.inLine?.place).toBe(2);
  });
});

describe('the site page', () => {
  const page = (id: string, places?: ReadonlyMap<string, number>) =>
    sitePage(lineDataset(), viewer, id, undefined, { places });

  it('has the place on a site with a result and on one before its first', () => {
    const again = page(AGAIN.id, placesOf(3, 6));
    expect(again.kind === 'site' && again.site.header.place).toBe(3);
    const first = page(FIRST.id, placesOf(3, 6));
    expect(first.kind === 'first_check' && first.first.place).toBe(6);
  });

  it('has none for a check in no line', () => {
    const again = page(AGAIN.id, placesOf(undefined, 6));
    expect(again.kind === 'site' && 'place' in again.site.header).toBe(false);
    const first = page(FIRST.id);
    expect(first.kind).toBe('first_check');
    expect(first.kind === 'first_check' && 'place' in first.first).toBe(false);
  });
});
