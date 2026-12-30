/** Issue #647, the Today board: its order, its sentences, and what a missed look may be called. */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { TODAY_CLIENTS, TODAY_NOW } from '../../fixtures/v2/today';
import type { ShellView } from './account-shell';
import {
  agencyTodayView,
  partOfDay,
  TODAY_ORDER,
  todayGroup,
  type TodayClient,
} from './agency-today';

const shell = {} as ShellView;
const INDIANA = 'America/Indiana/Indianapolis';
const view = (clients: readonly TodayClient[], now = TODAY_NOW, zone = INDIANA) =>
  agencyTodayView(clients, shell, { now, zone });
const of = (host: string) => TODAY_CLIENTS.find((c) => c.host === host)!;
const outfitter = of('example-outfitter.com');
const dental = of('example-dental.com');
const roofing = of('example-roofing.com');
const bakery = of('example-bakery.com');
const clinic = of('example-clinic.com');

describe('the board’s fixture', () => {
  const v = view(TODAY_CLIENTS);

  it('says the board’s headline, lead, summary and table title', () => {
    expect(v.headline.title).toBe('1 of 12 clients needs you this morning. 8 are unchanged.');
    expect(v.headline.lead).toBe(
      'example-outfitter.com has been blocked in ChatGPT search since Sun 27 Dec, 21:40 EST. One client has a smaller change, one recovered, and one was not checked.',
    );
    expect(v.table.title).toBe('All 12 clients, the ones that need you first');
    expect(v.table.summary).toBe(
      '1 urgent · 1 worth knowing · 1 recovered · 1 not checked · 8 unchanged',
    );
    expect(v.headline.actions).toMatchObject([{ label: 'Open the incident', primary: true }]);
  });

  it('lists urgent, worth knowing, recovered, not checked, then unchanged', () => {
    expect(v.table.rows.map((r) => r.group)).toEqual([
      'urgent',
      'worth_knowing',
      'recovered',
      'not_checked',
      ...Array.from({ length: 8 }, () => 'unchanged'),
    ]);
  });

  it('writes the four rows as the board does', () => {
    expect(
      v.table.rows
        .slice(0, 4)
        .map((r) => [r.host, r.result.label, r.what, r.since, r.told, r.action?.label]),
    ).toEqual([
      [
        'example-outfitter.com',
        'Changed',
        'OAI-SearchBot and ChatGPT-User are blocked by robots.txt on 25 of 25 watched pages.',
        'Sun 27 Dec, 21:40 EST',
        'You, by Slack. Client not told.',
        'Open the incident',
      ],
      [
        'example-dental.com',
        'Changed',
        // The issue writes "Sat 27 Dec"; 27 December 2026 is a Sunday, as its other rows have it.
        '/services gave PerplexityBot 940 words on Sun 27 Dec and 112 on Mon 28 Dec.',
        'Mon 28 Dec, 06:00 EST',
        'Nobody yet. In Friday’s digest.',
        'Open the change',
      ],
      [
        'example-bakery.com',
        'Recovered',
        'Claude-SearchBot is allowed on 25 of 25 watched pages again. Blocked for 3 days.',
        'Mon 28 Dec, 06:00 EST',
        'You and Dana at the client',
        'Open the proof',
      ],
      [
        'example-roofing.com',
        'Not checked',
        'The site answered 503 to all 3 of our tries at 06:00 EST. Next look 07:00 EST.',
        'Mon 28 Dec, 06:00 EST',
        'Nobody',
        'Check now',
      ],
    ]);
  });

  it('prints the day and every time on the account’s own clock, each with its zone', () => {
    expect(v.headline.meta).toBe('Mon 28 Dec');
    const berlin = view(TODAY_CLIENTS, TODAY_NOW, 'Europe/Berlin');
    expect(berlin.table.rows[0]!.since).toBe('Mon 28 Dec, 03:40 GMT+1');
    // Summer time is named for each time, not once for the board.
    const summer = {
      ...outfitter,
      open: { ...outfitter.open!, since: '2026-10-30T10:02:00.000Z' },
    };
    expect(view([summer]).table.rows[0]!.since).toBe('Fri 30 Oct, 06:02 EDT');
    expect(JSON.stringify([v.headline, v.table])).not.toContain('UTC');
  });

  it('says how long each unchanged client has been quiet', () => {
    const quiet = v.table.rows.slice(4);
    for (const r of quiet) expect(r.what).toMatch(/^Nothing for \d+ days\.$/);
    expect(quiet.find((r) => r.host === 'example-clinic.com')!.what).toBe('Nothing for 6 days.');
    expect(new Set(quiet.map((r) => r.action?.label))).toEqual(new Set(['Open the timeline']));
  });
});

describe('a missed look', () => {
  const missed = { ...roofing.look };

  it('is not checked, never unchanged, on a site nothing had changed on', () => {
    const v = view([{ ...clinic, look: missed }]);
    expect(v.table.rows[0]!.result).toEqual({ state: 'unverified', label: 'Not checked' });
    expect(v.table.summary).toBe('1 not checked');
    expect(v.headline.title).toBe('Your client does not need you this morning.');
  });

  it('is not checked on a site an earlier look saw recover', () => {
    expect(todayGroup({ ...bakery, look: missed })).toBe('not_checked');
  });

  it('leaves an open incident first, and says the look was missed', () => {
    const v = view([{ ...outfitter, look: missed }]);
    expect(v.table.rows[0]!.group).toBe('urgent');
    expect(v.table.rows[0]!.what).toContain('The 06:00 EST look was missed.');
  });

  it('never makes an unchanged row, whatever else is true, and the order always holds (property)', () => {
    const client = fc.record({
      look: fc.constantFrom(missed, clinic.look),
      open: fc.constantFrom(null, outfitter.open, dental.open),
      recovery: fc.constantFrom(null, bakery.recovery),
    });
    fc.assert(
      fc.property(fc.array(client, { minLength: 1, maxLength: 12 }), (parts) => {
        const clients = parts.map((p, i) => ({
          ...clinic,
          ...p,
          id: `c${i}`,
          host: `c${i}.example`,
        }));
        const { rows } = view(clients).table;
        const at = rows.map((r) => TODAY_ORDER.indexOf(r.group));
        expect(at).toEqual([...at].sort((a, b) => a - b));
        for (const r of rows) {
          const c = clients.find((x) => x.id === r.key)!;
          if (c.look.outcome === 'missed') expect(r.group).not.toBe('unchanged');
        }
      }),
    );
  });
});

describe('the sentences in other mornings', () => {
  it('nobody needs the reader, and nothing changed', () => {
    const v = view([clinic, { ...clinic, id: 'b', host: 'b.example' }]);
    expect(v.headline.title).toBe(
      'None of your 2 clients needs you this morning. 2 are unchanged.',
    );
    expect(v.headline.lead).toBe('Every client site was looked at, and nothing changed.');
    expect(v.headline.actions).toEqual([]);
  });

  it('counts more than one, and joins two clauses without a comma', () => {
    const v = view([
      outfitter,
      { ...outfitter, id: 'o2', host: 'o2.example' },
      bakery,
      roofing,
      { ...roofing, id: 'r2', host: 'r2.example' },
    ]);
    expect(v.headline.title).toBe('2 of 5 clients need you this morning.');
    expect(v.headline.lead).toMatch(/One client recovered and two were not checked\.$/);
  });

  it.each([
    ['00:00', 'this morning'],
    ['11:59', 'this morning'],
    ['12:00', 'this afternoon'],
    ['17:59', 'this afternoon'],
    ['18:00', 'this evening'],
    ['23:59', 'this evening'],
  ])('at %s on the account’s clock the headline says "%s"', (time, words) => {
    const now = `2026-12-28T${time}:00-05:00`;
    expect(partOfDay(now, INDIANA)).toBe(words);
    expect(view([outfitter], now).headline.title).toBe(`1 of 1 client needs you ${words}.`);
  });

  it('reads the part of the day in the zone it is given, not in UTC', () => {
    const now = '2026-12-28T17:30:00.000Z';
    expect(partOfDay(now, INDIANA)).toBe('this afternoon');
    expect(partOfDay(now, 'America/Los_Angeles')).toBe('this morning');
    expect(partOfDay(now, 'Europe/Berlin')).toBe('this evening');
  });

  it('puts the longest-standing urgent change first', () => {
    const older = {
      ...outfitter,
      id: 'o',
      host: 'z.example',
      open: { ...outfitter.open!, since: '2026-12-20T06:00:00-05:00' },
    };
    expect(view([outfitter, older]).table.rows[0]!.host).toBe('z.example');
  });

  it('with no client, says so and offers the way to add one', () => {
    const v = view([]);
    expect(v.headline.title).toBe('No client site is watched yet');
    expect(v.headline.actions).toMatchObject([{ href: '/agency?view=clients', primary: true }]);
    expect(v.table.rows).toEqual([]);
  });
});

describe('rows from stored records', () => {
  const recorded = (text: string) => ({ kind: 'recorded' as const, text, verdicts: [] });
  const none = (why: 'paused' | 'first_soon' | 'none_yet' | 'stopped', last: string | null) => ({
    ...clinic,
    look: { outcome: 'none' as const, why, last },
  });
  const changed: TodayClient = {
    ...clinic,
    open: {
      severity: 'changed',
      since: '2026-12-28T02:00:00.000Z',
      finding: recorded('robots.txt rules for GPTBot changed: 1 rule added, 0 removed.'),
    },
  };

  it.each([
    [none('first_soon', null), 'No look yet. The first runs within the hour.', 'None yet'],
    [none('none_yet', null), 'No look yet.', 'None yet'],
    [none('paused', null), 'This site is paused, so no look runs.', 'None yet'],
    [
      none('paused', TODAY_NOW),
      'This site is paused, so no look runs. The last was Mon 28 Dec, 06:20 EST.',
      'Mon 28 Dec, 06:20 EST',
    ],
    [
      none('stopped', TODAY_NOW),
      'No look has finished since Mon 28 Dec, 06:20 EST.',
      'Mon 28 Dec, 06:20 EST',
    ],
  ])('a site with no look is not checked, and says why (%#)', (client, what, since) => {
    const row = view([client]).table.rows[0]!;
    expect([row.result.label, row.what, row.since]).toEqual(['Not checked', what, since]);
  });

  it('carries the site a look may be asked for, on a row that is not checked and no other', () => {
    const looks = (c: TodayClient) => view([c]).table.rows[0]!.look;
    const unread = { ...none('stopped', TODAY_NOW), id: 'site-1' };
    expect(looks({ ...unread, mayLook: true })).toEqual({ siteId: 'site-1' });
    expect(looks({ ...unread, mayLook: false })).toBeNull();
    expect(looks(unread)).toBeNull();
    for (const c of [clinic, bakery, dental, outfitter, { ...outfitter, look: unread.look }])
      expect(looks({ ...c, mayLook: true })).toBeNull();
    // The previews' rows ask for none.
    expect(view(TODAY_CLIENTS).table.rows.every((r) => r.look === null)).toBe(true);
  });

  it('says a missed look’s tries and next look only where they are known', () => {
    const at = '2026-12-28T11:00:00.000Z';
    const what = (look: TodayClient['look']) => view([{ ...clinic, look }]).table.rows[0]!.what;
    expect(what({ outcome: 'missed', at, status: 503 })).toBe(
      'The site answered 503 at 06:00 EST.',
    );
    expect(what({ outcome: 'missed', at, why: 'timeout' })).toBe(
      'The site did not answer in time at 06:00 EST.',
    );
  });

  it('claims nothing of clients no look has read', () => {
    const v = view([
      none('first_soon', null),
      { ...none('none_yet', null), id: 'b', host: 'b.co' },
    ]);
    expect(v.headline.title).toBe('No look has run for your 2 clients yet.');
    expect(v.headline.lead).toBe('Each site shows what changed once its first look has run.');
    expect(v.table.summary).toBe('2 not checked');
    // One of them was read: the headline speaks of the others in its lead.
    expect(view([none('first_soon', null), { ...clinic, id: 'b' }]).headline.lead).toBe(
      'One client was not checked.',
    );
  });

  it('a change with no level is counted as changed, and nobody is said to be left alone', () => {
    const v = view([changed, { ...clinic, id: 'b', host: 'b.co' }]);
    expect(v.headline.title).toBe('1 of 2 clients changed in the last day. 1 is unchanged.');
    expect(v.headline.lead).toBe('What changed at each is in the list below.');
    expect(v.table.summary).toBe('1 changed · 1 unchanged');
    expect(v.table.rows[0]!.result).toEqual({ state: 'warn', label: 'Changed' });
    // Under an urgent one it is told in the lead.
    expect(view([changed, outfitter]).headline.lead).toMatch(/ One client changed\.$/);
  });

  it('writes a recorded sentence as it is, with the verdict it rests on', () => {
    const row = view([
      {
        ...changed,
        open: { ...changed.open!, finding: { ...recorded('A.'), verdicts: ['allowed'] } },
      },
    ]).table.rows[0]!;
    expect([row.what, row.verdicts]).toEqual(['A.', ['allowed']]);
    const over = view([
      {
        ...clinic,
        recovery: {
          at: '2026-12-28T11:00:00.000Z',
          since: '2026-12-25T11:00:00.000Z',
          finding: recorded('robots.txt allows GPTBot again.'),
        },
      },
    ]).table.rows[0]!;
    expect(over.what).toBe('robots.txt allows GPTBot again. It lasted 3 days.');
  });

  it('with no change recorded says so, and offers no control where there is none', () => {
    const row = view([{ ...clinic, lastChangeAt: null, action: null }]).table.rows[0]!;
    expect([row.what, row.since, row.action]).toEqual([
      'No change recorded yet.',
      'None yet',
      null,
    ]);
    expect(view([{ ...outfitter, action: null }]).headline.actions).toEqual([]);
  });
});
