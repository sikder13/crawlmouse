/**
 * The client matrix's view model against challenged-site, whose values are worked out by hand
 * below: Northwind Digital (granitepeak.example, a problem opened and its AI readability withheld;
 * harborlight.example, A 91 and A- 89 with no change) and Kestrel Creative (one client, its first
 * check queued).
 */
import type { FixtureDataset, Seat } from '@crawlmouse/types/v2';
import { describe, expect, it } from 'vitest';
import {
  ACCOUNT_VIEWERS,
  BAD_ACCOUNT_ID,
  NORTHWIND_ACCOUNT_ID,
} from '../../../app/(v2-preview)/v2-preview/_preview/accounts';
import {
  GRANITEPEAK_SITE,
  HARBORLIGHT_SITE,
  KESTREL_ACCOUNT_ID,
  PRIYA_SEAT,
} from '../../../app/(v2-preview)/v2-preview/_preview/agency';
import { SEATS_PREVIEWS } from '../../../app/(v2-preview)/v2-preview/_preview/seats';
import { AGENCY_MONTHLY } from '../../billing/prices';
import { GATES } from '../../entitlement-v2';
import { fixture } from '../fixtures';
import type { Viewer } from './account';
import { agencyClientView } from './agency-client';
import { agencyGate, agencyHomeView, type MatrixView } from './agency-matrix';
import { agencyReportsView } from './agency-reports';
import { dashboardView } from './dashboard';

const d = fixture('challenged-site');
const northwind: Viewer = ACCOUNT_VIEWERS.withheld();
const kestrel: Viewer = { accountId: KESTREL_ACCOUNT_ID, now: d.as_of };
/** Northwind's owner the day before its invoice failed: on the plan and paid (state `agency`). */
const paid: Viewer = SEATS_PREVIEWS['/v2-preview/screens/seats/paid'].viewer();
const ALEX = 'e0000000-0000-4000-8000-0000000000c9';
const LEE = 'e0000000-0000-4000-8000-0000000000cc';
const PINECREST = '50000000-0000-4000-8000-0000000000cb';

const matrix = (data: FixtureDataset, viewer: Viewer): MatrixView => {
  const view = agencyHomeView(data, viewer);
  if (view.kind !== 'matrix') throw new Error(`expected the matrix, got ${view.kind}`);
  return view;
};
const edit = (over: (x: FixtureDataset) => Partial<FixtureDataset>): FixtureDataset => ({
  ...d,
  ...over(d),
});
const seatAs = (seatId: string, over: Partial<Seat>) =>
  edit((x) => ({ seats: x.seats.map((s) => (s.id === seatId ? { ...s, ...over } : s)) }));

describe('the client matrix', () => {
  const view = matrix(d, northwind);

  it('has one row per client, the one with a new problem first', () => {
    expect(view.clients.rows.map((r) => [r.host, r.client, r.href])).toEqual([
      ['granitepeak.example', 'Granite Peak Supply', `/agency/clients/${GRANITEPEAK_SITE}`],
      ['harborlight.example', 'Harbor Light Studio', `/agency/clients/${HARBORLIGHT_SITE}`],
    ]);
    expect(view.clients.rows.map((r) => r.since.opened)).toEqual([1, 0]);
  });

  it('puts the client with a new problem first wherever its record and its host would sort it', () => {
    // The same two clients, recorded in the other order and with the problem site's host last by
    // name: only its opened problem puts it first.
    const moved = edit((x) => ({
      sites: x.sites
        .map((s) => (s.id === GRANITEPEAK_SITE ? { ...s, host: 'zz-granitepeak.example' } : s))
        .reverse(),
    }));
    expect(matrix(moved, northwind).clients.rows.map((r) => r.host)).toEqual([
      'zz-granitepeak.example',
      'harborlight.example',
    ]);
    // With nothing opened anywhere, the hosts decide.
    const quiet = { ...moved, changes: [] };
    expect(matrix(quiet, northwind).clients.rows.map((r) => r.host)).toEqual([
      'harborlight.example',
      'zz-granitepeak.example',
    ]);
  });

  it('gives both grades, and says a withheld one is withheld', () => {
    const [granite, harbor] = view.clients.rows;
    expect(granite).toMatchObject({
      seo: { letter: 'C+', score: 66 },
      ai: null,
      aiWithheld: true,
    });
    expect(harbor).toMatchObject({
      seo: { letter: 'A', score: 91 },
      ai: { letter: 'A-', score: 89 },
      aiWithheld: false,
      sinceLabel: 'no change',
    });
  });

  it('reads each row’s grades, pills and last check as the dashboard’s site row does', () => {
    const dash = new Map(dashboardView(d, northwind).sites.rows.map((r) => [r.key, r]));
    for (const row of view.clients.rows) {
      const site = dash.get(row.key)!;
      expect({
        seo: row.seo,
        ai: row.ai,
        aiWithheld: row.aiWithheld,
        since: row.since,
        sinceLabel: row.sinceLabel,
        lastCheck: row.lastCheck,
      }).toEqual({
        seo: site.seo,
        ai: site.ai,
        aiWithheld: site.aiWithheld,
        since: site.since,
        sinceLabel: site.sinceLabel,
        lastCheck: site.lastCheck,
      });
    }
  });

  it('gives each row its next check, and its schedule with the report’s', () => {
    expect(view.clients.rows.map((r) => [r.nextCheck, r.schedule])).toEqual([
      ['Fri 6 Nov around 06:00 EST', 'weekly, Fri · report weekly, Mon'],
      ['Fri 6 Nov around 06:00 EST', 'weekly, Fri · report monthly, first Mon'],
    ]);
    const unscheduled = edit((x) => ({
      sites: x.sites.map((s) =>
        s.id === HARBORLIGHT_SITE ? { ...s, schedule: null, client_report: null } : s,
      ),
    }));
    expect(matrix(unscheduled, northwind).clients.rows[1]).toMatchObject({
      nextCheck: 'none scheduled',
      schedule: 'not scheduled · no report',
    });
  });

  it('says of a schedule what holds it: paused by its recipient, or no contact to send to', () => {
    const cell = (data: FixtureDataset, siteId: string) =>
      matrix(data, northwind).clients.rows.find((r) => r.key === siteId)!.schedule;
    const granite = d.sites.find((s) => s.id === GRANITEPEAK_SITE)!;
    const paused = edit((x) => ({
      sites: x.sites.map((s) =>
        s.id === GRANITEPEAK_SITE
          ? {
              ...s,
              client_report: {
                ...granite.client_report!,
                paused_by_recipient_at: '2026-11-01T09:00:00Z',
              },
            }
          : s,
      ),
    }));
    expect(cell(paused, GRANITEPEAK_SITE)).toBe(
      'weekly, Fri · report weekly, Mon (paused by the recipient)',
    );
    const uncontacted = edit((x) => ({
      sites: x.sites.map((s) =>
        s.id === HARBORLIGHT_SITE ? { ...s, client_contact_email: null } : s,
      ),
    }));
    expect(cell(uncontacted, HARBORLIGHT_SITE)).toBe(
      'weekly, Fri · report monthly, first Mon (no contact)',
    );
    // A schedule with a contact that is not paused says neither, and no schedule says "no report".
    expect(cell(d, GRANITEPEAK_SITE)).toBe('weekly, Fri · report weekly, Mon');
    expect(cell(paused, HARBORLIGHT_SITE)).toBe('weekly, Fri · report monthly, first Mon');
    // The words are the client page's for the same schedule.
    const page = agencyClientView(paused, northwind, GRANITEPEAK_SITE);
    if (page?.kind !== 'client') throw new Error('expected the client page');
    expect(page.client.rows[1]!.value).toContain('paused by the recipient');
  });

  it('says of a schedule in the Agency trial that it is not sent, unless its contact is the owner’s own address', () => {
    // Kestrel is in its Agency trial; its one client is given a schedule and a contact.
    const account = d.accounts.find((a) => a.id === KESTREL_ACCOUNT_ID)!;
    expect([account.state, account.email]).toEqual(['agency_trial', 'jo@kestrel-creative.example']);
    const weekly = d.sites.find((s) => s.id === GRANITEPEAK_SITE)!.client_report!;
    const pinecrest = (over: Partial<FixtureDataset['sites'][number]>) =>
      edit((x) => ({
        sites: x.sites.map((s) =>
          s.id === PINECREST ? { ...s, client_report: weekly, ...over } : s,
        ),
      }));
    const cell = (data: FixtureDataset, viewer: Viewer = kestrel) =>
      matrix(data, viewer)
        .clients.rows.find((r) => r.key === PINECREST)!
        .schedule.split(' · ')
        .at(-1);
    const outside = pinecrest({ client_contact_email: 'client@pinecrest.example' });
    expect(cell(outside)).toBe('report weekly, Mon (not sent during the trial)');
    // The owner's own address is sent to, whatever its capitals.
    expect(cell(pinecrest({ client_contact_email: account.email }))).toBe('report weekly, Mon');
    expect(cell(pinecrest({ client_contact_email: 'Jo@Kestrel-Creative.example' }))).toBe(
      'report weekly, Mon',
    );
    // With no contact there is nobody the trial keeps it from.
    expect(cell(pinecrest({ client_contact_email: null }))).toBe('report weekly, Mon (no contact)');
    // The trial holds it whatever its recipient did before: nothing is sent either way.
    expect(
      cell(
        pinecrest({
          client_contact_email: 'client@pinecrest.example',
          client_report: { ...weekly, paused_by_recipient_at: '2026-11-01T09:00:00Z' },
        }),
      ),
    ).toBe('report weekly, Mon (not sent during the trial)');
    // The same contact on an account that is on the plan is not held.
    expect(matrix(d, northwind).clients.rows.map((r) => r.schedule.split(' · ').at(-1))).toEqual([
      'report weekly, Mon',
      'report monthly, first Mon',
    ]);
    // The client reports screen calls the same contact held by the trial, and the other two not.
    const held = (data: FixtureDataset) => {
      const page = agencyReportsView(data, kestrel, {}, '/agency/reports');
      if (page.kind !== 'reports') throw new Error(`expected client reports, got ${page.kind}`);
      return page.clients.rows.find((r) => r.key === PINECREST)!.contact.state === 'trial';
    };
    for (const data of [
      outside,
      pinecrest({ client_contact_email: account.email }),
      pinecrest({ client_contact_email: 'Jo@Kestrel-Creative.example' }),
    ]) {
      expect(cell(data)!.includes('not sent during the trial')).toBe(held(data));
    }
  });

  it('leaves a staging copy out: it is not a client', () => {
    const copy = { ...d.sites[0]!, id: 'copy', host: 'staging.granitepeak.example' };
    const withCopy = edit((x) => ({
      sites: [...x.sites, { ...copy, staging_of_site_id: GRANITEPEAK_SITE }],
    }));
    const v = matrix(withCopy, northwind);
    expect(v.clients.rows.map((r) => r.host)).toEqual([
      'granitepeak.example',
      'harborlight.example',
    ]);
    expect(v.clients.title).toBe('Clients · 2');
  });

  it('counts the header from the account’s limits, and names the next weekly check', () => {
    expect(view.header.title).toBe('Since each client’s last check');
    expect(view.header.line).toBe(
      'Mon 2 Nov · 2 client sites, 23 of 25 unused · next weekly check Fri 6 Nov around 06:00 EST',
    );
    expect(view.clients).toMatchObject({
      title: 'Clients · 2',
      sub: 'All 2 client sites, both grades, what changed. Sites with a new problem first; select a site to open it.',
      empty: null,
    });
  });

  it('the strip counts what the rows hold, and has no cell for a count of nothing', () => {
    expect(view.strip).toEqual({
      label: 'Since each client’s last check',
      calls: { count: 1, detail: 'granitepeak.example · of 2 compared' },
      opened: { count: 1, detail: 'at granitepeak.example' },
      resolved: null,
    });
    const quiet = edit(() => ({ changes: [] }));
    expect(matrix(quiet, northwind).strip).toEqual({
      label: 'Since each client’s last check',
      calls: { count: 0, detail: 'of 2 compared' },
      opened: null,
      resolved: null,
    });
  });

  it('has no strip until a client has two results to compare', () => {
    expect(matrix(d, kestrel).strip).toBeNull();
    expect(matrix(d, kestrel).header.title).toBe('Clients');
  });
});

describe('the matrix, a client with an open incident', () => {
  /** harborlight.example, with nothing opened, given a resolved change at its latest check. */
  const latest = d.checks
    .filter((c) => c.site_id === HARBORLIGHT_SITE && c.finished_at !== null)
    .sort((a, b) => a.finished_at!.localeCompare(b.finished_at!));
  const resolved = edit((x) => ({
    changes: [
      ...x.changes,
      {
        ...structuredClone(x.changes.find((c) => c.kind === 'opened')!),
        id: 'resolved-at-harborlight',
        site_id: HARBORLIGHT_SITE,
        check_id: latest.at(-1)!.id,
        previous_check_id: latest.at(-2)!.id,
        kind: 'resolved' as const,
        detected_at: latest.at(-1)!.finished_at!,
      },
    ],
  }));
  const read = (open: [string, number][]) => {
    const v = agencyHomeView(resolved, northwind, { openIncidents: new Map(open) });
    if (v.kind !== 'matrix') throw new Error(v.kind);
    return v;
  };
  const brief = (v: MatrixView) => v.clients.rows.map((r) => [r.host, r.since.pills]);
  const OPENED = { state: 'bad', label: '1 opened' };

  it('reads as the audits compared it while no incident is open', () => {
    const v = read([[HARBORLIGHT_SITE, 0]]);
    expect(brief(v)).toEqual([
      ['granitepeak.example', [OPENED]],
      ['harborlight.example', [{ state: 'ok', label: '1 resolved' }]],
    ]);
    expect(v.strip!.resolved).toEqual({ count: 1, detail: 'at harborlight.example' });
    expect(v).toEqual(matrix(resolved, northwind));
  });

  it('comes first with a problem pill in place of "resolved", and the summary does not name it', () => {
    const v = read([[HARBORLIGHT_SITE, 1]]);
    expect(brief(v)).toEqual([
      ['harborlight.example', [{ state: 'bad', label: '1 incident open' }]],
      ['granitepeak.example', [OPENED]],
    ]);
    expect(v.strip!.resolved).toBeNull();
    // What an audit found opened is still said, after the incidents.
    expect(brief(read([[GRANITEPEAK_SITE, 2]]))[0]).toEqual([
      'granitepeak.example',
      [{ state: 'bad', label: '2 incidents open' }, OPENED],
    ]);
  });
});

describe('the matrix, adding a client', () => {
  const add = (data: FixtureDataset, viewer: Viewer) => matrix(data, viewer).header.actions;

  it('offers the owner the form, posting the address to the add-site route', () => {
    expect(add(d, northwind)).toMatchObject([
      {
        label: 'Add a client site · 2 of 25',
        href: '/api/sites',
        method: 'post',
        primary: true,
        inputs: [{ kind: 'text', name: 'url', required: true }],
      },
    ]);
  });

  it('offers none to a developer, nor to a seat that covers only some clients', () => {
    expect(add(d, { ...northwind, seatId: LEE })).toEqual([]);
    expect(add(d, { ...northwind, seatId: PRIYA_SEAT })).toEqual([]);
    expect(
      add(seatAs(PRIYA_SEAT, { client_scope: 'all' }), { ...northwind, seatId: PRIYA_SEAT }),
    ).toHaveLength(1);
  });

  it('offers none once every site of the plan is in use', () => {
    const full = edit((x) => ({
      accounts: x.accounts.map((a) =>
        a.id === NORTHWIND_ACCOUNT_ID ? { ...a, limits: { ...a.limits, sites: 2 } } : a,
      ),
    }));
    expect(add(full, northwind)).toEqual([]);
    expect(matrix(full, northwind).header.line).toContain('2 client sites, 0 of 2 unused');
  });

  // F-239 (row 9): at the plan's limit, where no more sites can be bought (Northwind is past due at
  // the fixture's as_of; a trial or billing off is the same), the matrix said "0 of 25 unused" and
  // nothing about why the add control was gone. It now says so in its place.
  describe('at 24, 25 and 26 client sites of Agency’s 25 (F-239)', () => {
    /** Northwind with `k` client sites: its two, and copies of Harbor Light under new hosts. */
    const withClients = (k: number) =>
      edit((x) => {
        const base = x.sites.find((s) => s.id === HARBORLIGHT_SITE)!;
        const extra = Array.from({ length: k - 2 }, (_, i) => ({
          ...base,
          id: `50000000-0000-4000-8000-0000000001${String(i).padStart(2, '0')}`,
          host: `client-${i + 3}.example`,
          client_name: null,
        }));
        return {
          sites: [...x.sites, ...extra],
          accounts: x.accounts.map((a) =>
            a.id === NORTHWIND_ACCOUNT_ID
              ? { ...a, limits: { ...a.limits, sites: GATES.agency.sites } }
              : a,
          ),
        };
      });

    it('offers the form at 24, and says nothing of a limit', () => {
      const v = matrix(withClients(24), northwind);
      expect(GATES.agency.sites).toBe(25);
      expect(v.clients.rows).toHaveLength(24);
      expect(v.header.actions.map((a) => a.label)).toEqual(['Add a client site · 24 of 25']);
      expect(v.header.full).toBeNull();
    });

    it('at 25 says why no client can be added, where the form was', () => {
      const v = matrix(withClients(25), northwind);
      expect(v.header.actions).toEqual([]);
      expect(v.header.line).toContain('25 client sites, 0 of 25 unused');
      expect(v.header.full).toBe(
        'This plan holds 25 client sites, and 25 are kept. To add a client, remove one first.',
      );
    });

    it('at 26, after the plan has changed, counts how many to remove', () => {
      const v = matrix(withClients(26), northwind);
      expect(v.header.actions).toEqual([]);
      expect(v.header.full).toBe(
        'This plan holds 25 client sites, and 26 are kept. To add a client, remove 2 first.',
      );
    });

    it('says nothing to a seat that could not add one anyway', () => {
      expect(matrix(withClients(25), { ...northwind, seatId: LEE }).header.full).toBeNull();
    });
  });

  it('at the plan’s limit, where seats and sites are sold, the owner is shown the way to buy sites; nobody else is, and nobody below the limit', () => {
    const full = edit((x) => ({
      accounts: x.accounts.map((a) =>
        a.id === NORTHWIND_ACCOUNT_ID ? { ...a, limits: { ...a.limits, sites: 2 } } : a,
      ),
    }));
    const actions = (data: FixtureDataset, viewer: Viewer, billing: boolean) => {
      const v = agencyHomeView(data, viewer, { billing });
      if (v.kind !== 'matrix') throw new Error(`not the matrix: ${v.kind}`);
      return v.header.actions.map((a) => [a.label, a.href, a.method]);
    };
    // Northwind is past due at the fixture's as_of; `paid` reads it the day before, on the plan.
    expect(actions(full, paid, true)).toEqual([['Add sites to the plan', '/seats#buy', 'get']]);
    // Where the way to buy is shown, the F-239 sentence is not: the link is the answer.
    const paidView = agencyHomeView(full, paid, { billing: true });
    if (paidView.kind !== 'matrix') throw new Error('not the matrix');
    expect(paidView.header.full).toBeNull();
    // Past due, or in its Agency trial: /seats draws no buy form (the purchase route refuses the
    // change), so there is nothing to link.
    expect(actions(full, northwind, true)).toEqual([]);
    const trial = {
      ...full,
      accounts: full.accounts.map((a) =>
        a.id === NORTHWIND_ACCOUNT_ID
          ? {
              ...a,
              state: 'agency_trial' as const,
              trial_ends_at: '2026-11-20T00:00:00Z',
              state_history: [{ state: 'agency_trial' as const, since: a.state_history[0]!.since }],
            }
          : a,
      ),
    };
    expect(actions(trial, northwind, true)).toEqual([]);
    // On the plan and paid, but the records do not say it renews (a subscription set to end, or
    // none: `accountFromRow` writes `renews_at: null`): the purchase route refuses the change.
    const ending = {
      ...full,
      accounts: full.accounts.map((a) =>
        a.id === NORTHWIND_ACCOUNT_ID ? { ...a, renews_at: null } : a,
      ),
    };
    expect(full.accounts.find((a) => a.id === NORTHWIND_ACCOUNT_ID)!.renews_at).not.toBeNull();
    expect(actions(ending, paid, true)).toEqual([]);
    // Billing off: /seats draws no buy form, so there is nothing to link.
    expect(actions(full, paid, false)).toEqual([]);
    // A seat that is not the owner's may not buy: an account manager whose seat covers every
    // client, so that the scope is the owner's and the role alone differs; then one whose seat
    // covers some.
    const unscoped = seatAs(PRIYA_SEAT, { client_scope: 'all' });
    const fullUnscoped = { ...full, seats: unscoped.seats };
    const priya = fullUnscoped.seats.find((s) => s.id === PRIYA_SEAT)!;
    expect([priya.role, priya.client_scope]).toEqual(['account_manager', 'all']);
    expect(actions(fullUnscoped, { ...paid, seatId: PRIYA_SEAT }, true)).toEqual([]);
    expect(actions(fullUnscoped, paid, true)).toEqual([
      ['Add sites to the plan', '/seats#buy', 'get'],
    ]);
    expect(actions(full, { ...paid, seatId: PRIYA_SEAT }, true)).toEqual([]);
    // Below the limit the header's action is the add form, not the link.
    expect(actions(d, paid, true).map((a) => a[1])).not.toContain('/seats#buy');
  });

  it('a seat that covers some clients is told how many are in it, not how many slots are unused', () => {
    const line = matrix(d, { ...northwind, seatId: PRIYA_SEAT }).header.line;
    expect(line).toContain('2 client sites in your seat');
    expect(line).not.toContain('unused');
  });
});

describe('the matrix, first run: the next step is the first not done', () => {
  const none = edit(() => ({ sites: [], checks: [], fixes: [], changes: [], reports: [] }));
  const notChecked = edit((x) => ({ checks: x.checks.filter((c) => c.site_id !== PINECREST) }));
  const oneSeat = edit((x) => ({ seats: x.seats.filter((s) => s.role === 'owner') }));
  const nothingSent = edit((x) => ({ reports: x.reports.filter((r) => r.status !== 'sent') }));
  const step = (data: FixtureDataset, viewer: Viewer) => matrix(data, viewer).next;

  it('no client: add one, and the header’s form is the orange element', () => {
    const v = matrix(none, northwind);
    expect(v.next).toMatchObject({ step: 'add', title: 'Add your first client', action: null });
    expect(v.header.title).toBe('Add your first client');
    expect(v.header.actions[0]!.primary).toBe(true);
    expect(v.clients).toMatchObject({ rows: [], sub: '' });
    expect(v.clients.empty).toContain('Enter a client’s site.');
  });

  it('no client, and a seat that cannot add one: told who can, with nothing to press', () => {
    const v = matrix(none, { ...northwind, seatId: LEE });
    expect(v.next).toBeNull();
    expect(v.header.actions).toEqual([]);
    expect(v.clients.empty).toContain('The account’s owner chooses which clients a seat covers.');
  });

  it('a client with no check: its row says so, and running it is the step', () => {
    const v = matrix(notChecked, kestrel);
    expect(v.clients.rows[0]!.first).toMatchObject({
      label: 'Not checked yet',
      action: {
        label: 'Run the first check',
        method: 'post',
        href: `/api/sites/${PINECREST}/checks`,
      },
    });
    expect(v.next).toMatchObject({
      step: 'check',
      title: 'Run the first check of pinecrest.example',
      action: {
        label: 'Run it now',
        href: `/api/sites/${PINECREST}/checks`,
        method: 'post',
        primary: true,
      },
    });
    // One orange element: the step's, so the header's form is not.
    expect(v.header.actions[0]!.primary).toBe(false);
  });

  it('a first check that failed: the step says so, and not that the site was never checked', () => {
    const failed = edit((x) => ({
      checks: x.checks.map((c) =>
        c.site_id === PINECREST
          ? ({
              ...c,
              status: 'failed',
              started_at: c.queued_at,
              finished_at: c.queued_at,
              failure_reason: 'unreachable',
            } as typeof c)
          : c,
      ),
    }));
    const v = matrix(failed, kestrel);
    expect(v.clients.rows[0]!.first).toMatchObject({
      label: 'First check failed',
      action: { label: 'Run the first check', method: 'post' },
    });
    expect(v.next).toMatchObject({
      step: 'check',
      title: 'Run the first check of pinecrest.example',
      body: 'The first check ended without a result. Run it again to grade the site.',
      action: { label: 'Run it now', method: 'post', primary: true },
    });
    expect(v.next!.body).not.toContain('not been checked');
    // A client that was never checked keeps its own sentence.
    expect(matrix(notChecked, kestrel).next!.body).toBe(
      'It has not been checked yet. The first check grades the site and lists its fixes.',
    );
  });

  it('a first check under way: the row links to it, and there is no step to take', () => {
    const v = matrix(d, kestrel);
    expect(v.clients.rows[0]!.first).toMatchObject({
      label: 'First check queued',
      action: {
        method: 'get',
        href: '/audit/c0000000-0000-4000-8000-0000000000dd',
        primary: false,
      },
    });
    expect(v.next).toBeNull();
    expect(v.header.actions[0]!.primary).toBe(true);
  });

  it('a first check done and one seat: the owner is asked to invite a colleague', () => {
    expect(step(oneSeat, northwind)).toMatchObject({
      step: 'invite',
      action: { href: '/seats', method: 'get', primary: true },
    });
    expect(step(oneSeat, northwind)!.body).toContain(`${d.accounts[0]!.limits.seats} seats`);
  });

  it('nobody but the owner is asked to invite, whatever seats their records hold', () => {
    // Records that hold one seat, and it is an account manager's: seats are the owner's to give.
    const onlyPriya = edit((x) => ({ seats: x.seats.filter((s) => s.id === PRIYA_SEAT) }));
    expect(step(onlyPriya, { ...northwind, seatId: PRIYA_SEAT })).toBeNull();
  });

  it('seats and no report sent: an owner or account manager is asked to send the first', () => {
    expect(step(nothingSent, northwind)).toMatchObject({
      step: 'report',
      action: { href: '/agency/reports', method: 'get', primary: true },
    });
    expect(
      step(
        { ...nothingSent, seats: seatAs(PRIYA_SEAT, { client_scope: 'all' }).seats },
        { ...northwind, seatId: PRIYA_SEAT },
      )?.step,
    ).toBe('report');
    // A developer may neither invite nor send a client report (the Guard column).
    expect(step(nothingSent, { ...northwind, seatId: LEE })).toBeNull();
    expect(step(oneSeat, { ...northwind, seatId: ALEX })?.step).toBe('invite');
  });

  it('a seat that covers some clients is not asked to send the first report: its records cannot say none was sent', () => {
    // Priya's seat covers one of Northwind's two clients, and an account manager may schedule a
    // report. Her read holds no report sent to the client outside her seat.
    const priya = d.seats.find((s) => s.id === PRIYA_SEAT)!;
    expect([priya.role, priya.client_scope]).toEqual(['account_manager', [GRANITEPEAK_SITE]]);
    const asPriya = { ...northwind, seatId: PRIYA_SEAT };
    expect(step(nothingSent, asPriya)).toBeNull();
    const told = agencyHomeView(d, asPriya, { reportSent: false });
    if (told.kind !== 'matrix') throw new Error(told.kind);
    expect(told.next).toBeNull();
  });

  it('takes the page’s word for whether a report was sent over the dataset’s, which a live page’s records leave empty', () => {
    const stepWith = (reportSent: boolean) => {
      const v = agencyHomeView(d, northwind, { reportSent });
      if (v.kind !== 'matrix') throw new Error(v.kind);
      return v.next?.step ?? null;
    };
    // The fixture holds a sent client report; told that none was sent, the step is to send one.
    expect(stepWith(false)).toBe('report');
    expect(stepWith(true)).toBeNull();
  });

  it('with a report sent, setup has no step left, and Add a client site is the orange element', () => {
    const v = matrix(d, northwind);
    expect(v.next).toBeNull();
    expect(v.header.actions[0]!.primary).toBe(true);
  });
});

describe('/agency for an account that is not on Agency', () => {
  const bad = fixture('bad-site');
  const home = ACCOUNT_VIEWERS.home();
  const PERSONAL = { id: BAD_ACCOUNT_ID, kind: 'personal' as const, name: null };
  const AGENCY = { id: NORTHWIND_ACCOUNT_ID, kind: 'agency' as const, name: 'Northwind Digital' };

  it('is the gate: what Agency keeps and its price, and the way to the plans', () => {
    const view = agencyHomeView(bad, home);
    expect(view).toMatchObject({
      kind: 'gate',
      title: 'Clients',
      message: `Clients, their matrix and their pages are on Agency, which keeps ${GATES.agency.sites} sites and ${GATES.agency.seats} seats: Agency is $${AGENCY_MONTHLY} a month.`,
      action: { href: '/pricing', method: 'get', primary: true },
    });
    // The account's own rail, with no entry marked: this page is none of its links.
    expect(view.shell.nav.map((n) => n.label)).toContain('Sites');
    expect(view.shell.nav.some((n) => n.current)).toBe(false);
  });

  it('for a reader with a seat on an agency: the switch to it, and no gate', () => {
    expect(agencyHomeView(bad, home, { accounts: [PERSONAL, AGENCY] })).toMatchObject({
      kind: 'open',
      agencies: [
        {
          label: 'Open Northwind Digital',
          href: '/api/seats/switch',
          method: 'post',
          fields: { accountId: NORTHWIND_ACCOUNT_ID },
          primary: true,
        },
      ],
    });
  });

  it('a reader acting in the agency, on a page of their personal account, is not told they act in the personal one', () => {
    // `/agency/clients/<a site of the personal account>`, opened while acting in Northwind.
    const visiting = agencyGate(bad, home, {
      accounts: [PERSONAL, AGENCY],
      actingIn: NORTHWIND_ACCOUNT_ID,
    });
    if (visiting?.kind !== 'open') throw new Error(`expected the switch, got ${visiting?.kind}`);
    expect(visiting.body).toBe(
      'This page is of Personal account, which has no client workspace. Open the agency to see its clients.',
    );
    expect(visiting.body).not.toContain('You are acting in');
    // The rail says which account they act in, and offers the switch to the one shown.
    expect(visiting.shell.switcher?.visiting?.acting).toBe('Northwind Digital');
    // Acting in the personal account, the sentence is theirs.
    const acting = agencyGate(bad, home, { accounts: [PERSONAL, AGENCY] });
    if (acting?.kind !== 'open') throw new Error('expected the switch');
    expect(acting.body).toBe(
      'You are acting in Personal account, which has no client workspace. Open the agency to see its clients.',
    );
    expect(acting.shell.switcher?.visiting).toBeNull();
    const named = agencyGate(bad, home, {
      accounts: [PERSONAL, AGENCY],
      actingIn: BAD_ACCOUNT_ID,
    });
    expect(named).toMatchObject({ kind: 'open', body: acting.body });
  });

  it('an agency account with no plan is told the same as any account below Agency', () => {
    // Northwind once its grace has run out: the tier is Free, though the account is an agency's.
    const lapsed: Viewer = { ...northwind, now: '2026-12-01T12:00:00Z' };
    expect(agencyHomeView(d, lapsed, { accounts: [PERSONAL, AGENCY] }).kind).toBe('gate');
  });

  it('agencyGate is nothing on the Agency tier', () => {
    expect(agencyGate(d, northwind)).toBeNull();
    expect(agencyGate(bad, home)?.kind).toBe('gate');
  });
});
