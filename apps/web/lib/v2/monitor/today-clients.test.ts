/** Issue #647: what the Today board says of each client site, from the stored records. */
import type { Change, Site } from '@crawlmouse/types/v2';
import { describe, expect, it, vi } from 'vitest';
import { fixture } from '../fixtures';
import { todayGroup } from '../view/agency-today';
import {
  todayClients,
  type TodayIncident,
  type TodayLook,
  type TodayOptions,
  type TodayRecords,
} from './today-clients';

const NOW = '2026-12-30T12:00:00.000Z';
const ago = (hours: number) => new Date(Date.parse(NOW) - hours * 3_600_000).toISOString();
const options: TodayOptions = {
  now: new Date(NOW),
  looksRun: true,
  incidents: true,
  incidentPages: true,
  userId: null,
  manualLooks: true,
};

const data = fixture('bad-site');
const site: Site = {
  ...data.sites[0]!,
  staging_of_site_id: null,
  paused: false,
  client_name: null,
};
const CHECK = data.checks.find((c) => c.crawlers.length > 0)!;

const hourly = (over: Partial<TodayLook> = {}): TodayLook => ({
  kind: 'hourly_robots_day',
  outcome: 'unchanged',
  reason: null,
  started_at: ago(12),
  finished_at: ago(0.4),
  read_count: 12,
  ...over,
});
const daily = (over: Partial<TodayLook> = {}): TodayLook => ({
  ...hourly({ started_at: ago(6), finished_at: ago(5.9), read_count: 1 }),
  kind: 'daily_look',
  ...over,
});
/** "Check now", pressed `hours` ago: it reads robots.txt and the watched pages. */
const manual = (hours: number, over: Partial<TodayLook> = {}): TodayLook => ({
  ...hourly({ started_at: ago(hours), finished_at: ago(hours), read_count: 1 }),
  kind: 'manual_look',
  ...over,
});
const failed = (reason: string) => ({ outcome: 'failed' as const, reason });

/** A change a look found: no check, no severity, as `recordEvent` writes one. */
const change = (hours: number, over: Partial<Change> = {}): Change => ({
  ...data.changes[0]!,
  id: '00000000-0000-4000-8000-00000000000a',
  site_id: site.id,
  check_id: null,
  previous_check_id: null,
  detected_at: ago(hours),
  kind: 'changed',
  severity: null,
  subject: 'crawler_access',
  summary: 'robots.txt rules for GPTBot changed: 1 rule added, 0 removed',
  ua: 'GPTBot',
  grade_deltas: [],
  fix_id: null,
  notified: null,
  look_id: '00000000-0000-4000-8000-00000000000b',
  ...over,
});
const incident = (over: Partial<TodayIncident> = {}): TodayIncident => ({
  id: '00000000-0000-4000-8000-0000000000c1',
  site_id: site.id,
  opened_at: ago(14),
  closed_at: null,
  level: 'urgent',
  five_part: { what_changed: 'robots.txt now blocks OAI-SearchBot' },
  incident_deliveries: [],
  ...over,
});
const sent = (
  message_kind: 'opened' | 'recovered',
  channel: 'slack' | 'email',
  label: string | null = null,
  status: 'sent' | 'failed' | 'pending' = 'sent',
) => ({ message_kind, channel, destination_label: label, status });

function row(
  over: Partial<Omit<TodayRecords, 'looks'>> & {
    looks?: TodayLook[];
    changes?: Change[];
    site?: Partial<Site>;
    options?: Partial<TodayOptions>;
  } = {},
) {
  const [client] = todayClients(
    { sites: [{ ...site, ...over.site }], checks: data.checks, changes: over.changes ?? [] },
    {
      looks: new Map([[site.id, over.looks ?? [hourly(), daily()]]]),
      incidents: over.incidents ?? [],
      routes: over.routes ?? [],
    },
    { ...options, ...over.options },
  );
  return { ...client!, group: todayGroup(client!) };
}

describe('unchanged', () => {
  it('needs both scheduled looks to have read the site, and counts from the last change', () => {
    const r = row({ changes: [change(24 * 6), change(24 * 40)] });
    expect(r).toMatchObject({
      group: 'unchanged',
      look: { outcome: 'read', at: ago(0.4) },
      lastChangeAt: ago(24 * 6),
      told: 'Nobody',
      action: { label: 'Open the timeline', href: `/changes?site=${site.id}` },
    });
  });

  it('has no last change, and no page to open, where none is recorded', () => {
    expect(row()).toMatchObject({ group: 'unchanged', lastChangeAt: null, action: null });
  });

  it('does not count what a first audit found, or a grade whose letter did not move', () => {
    const first = change(2, {
      check_id: CHECK.id,
      look_id: null,
      kind: 'opened',
      severity: 'bad',
    });
    const still = change(2, {
      subject: 'grade',
      grade_deltas: [
        {
          grade: 'ai_readability',
          from_score: 90,
          to_score: 91,
          from_grade: 'A',
          to_grade: 'A',
        },
      ],
    });
    expect(row({ changes: [first, still] })).toMatchObject({ open: null, lastChangeAt: null });
  });
});

describe('not checked', () => {
  it.each([
    ['http_503', { status: 503 }],
    ['timeout', { why: 'timeout' }],
    ['request_failed', { why: 'no_answer' }],
    ['web_page', { why: 'web_page' }],
    ['no_baseline', { why: 'no_audit' }],
    ['worker_busy', { why: 'unfinished' }],
    // A key every object has is no reason of ours.
    ['constructor', { why: 'unfinished' }],
  ])('an hourly read that failed with %s', (reason, said) => {
    const r = row({ looks: [hourly(failed(reason)), daily()] });
    expect(r.group).toBe('not_checked');
    expect(r.look).toEqual({ outcome: 'missed', at: ago(0.4), ...said });
  });

  it('a daily look that failed, though robots.txt was read since', () => {
    expect(row({ looks: [hourly(), daily(failed('http_500'))] })).toMatchObject({
      group: 'not_checked',
      look: { outcome: 'missed', at: ago(5.9), status: 500 },
    });
  });

  it('a look that was refused', () => {
    const refused = { outcome: 'refused' as const, reason: 'site_refused' };
    expect(row({ looks: [hourly(), daily(refused)] }).look).toMatchObject({ why: 'refused' });
  });

  it('is not said of a daily look still running, and is once an hour has gone', () => {
    const running = (hours: number) =>
      daily({ ...failed('not_finished'), started_at: ago(hours), finished_at: ago(hours) });
    expect(row({ looks: [hourly(), running(0.2)] }).group).toBe('unchanged');
    expect(row({ looks: [hourly(), running(1.1)] }).look).toMatchObject({ why: 'unfinished' });
  });

  it('a site no look has read: when the first comes is said only where looks run', () => {
    expect(row({ looks: [] })).toMatchObject({
      group: 'not_checked',
      look: { outcome: 'none', why: 'first_soon', last: null },
      action: null,
    });
    expect(row({ looks: [], options: { looksRun: false } }).look).toMatchObject({
      why: 'none_yet',
    });
    // An hourly day opened with nothing read in it is no look.
    expect(row({ looks: [hourly({ read_count: 0 })] }).look).toMatchObject({ why: 'first_soon' });
  });

  it('looks that stopped, and a paused site whatever was read before', () => {
    const old = hourly({ finished_at: ago(3.1) });
    expect(row({ looks: [old] }).look).toEqual({
      outcome: 'none',
      why: 'stopped',
      last: ago(3.1),
    });
    expect(row({ looks: [hourly({ finished_at: ago(2.9) })] }).group).toBe('unchanged');
    expect(row({ site: { paused: true } })).toMatchObject({
      group: 'not_checked',
      look: { why: 'paused', last: ago(0.4) },
    });
  });
});

describe('a manual look', () => {
  const MISSED: [string, TodayLook[]][] = [
    ['the hourly read failed', [hourly(failed('http_503')), daily()]],
    ['the daily look failed', [hourly(), daily(failed('timeout'))]],
    ['both failed', [hourly(failed('timeout')), daily(failed('http_500'))]],
    ['no look has read the site', []],
    ['the looks have stopped', [hourly({ finished_at: ago(5) })]],
  ];

  it.each(MISSED)('that read the site since clears not checked: %s', (_, looks) => {
    expect(row({ looks }).group).toBe('not_checked');
    expect(row({ looks: [manual(0.1), ...looks] })).toMatchObject({
      group: 'unchanged',
      look: { outcome: 'read', at: ago(0.1) },
    });
  });

  it.each(MISSED)('that did not read it changes nothing: %s', (_, looks) => {
    const before = row({ looks });
    for (const over of [
      failed('http_503'),
      failed('not_finished'),
      { outcome: 'refused' as const, reason: 'site_refused' },
    ])
      expect(row({ looks: [manual(0.1, over), ...looks] })).toEqual(before);
  });

  it('that did not read it takes nothing from a site the scheduled looks read', () => {
    expect(row({ looks: [manual(0.1, failed('timeout')), hourly(), daily()] })).toEqual(row());
  });

  it('that failed after one that read the site does not take that one back', () => {
    const looks = [manual(0.1, failed('timeout')), manual(0.2), hourly(failed('timeout'))];
    expect(row({ looks })).toMatchObject({ look: { outcome: 'read', at: ago(0.2) } });
  });

  it('answers for no scheduled look that failed after it, and for three hours alone', () => {
    expect(row({ looks: [hourly(failed('http_503')), manual(1)] })).toMatchObject({
      group: 'not_checked',
      look: { outcome: 'missed', at: ago(0.4), status: 503 },
    });
    expect(row({ looks: [manual(2.9)] }).group).toBe('unchanged');
    expect(row({ looks: [manual(3.1)] }).look).toMatchObject({ why: 'stopped', last: ago(3.1) });
  });

  it('leaves a change and a recovery to be said as after a scheduled look', () => {
    const looks = [manual(0.1, { outcome: 'changed' }), hourly(failed('timeout'))];
    expect(row({ looks, changes: [change(0.1)] })).toMatchObject({
      group: 'changed',
      look: { outcome: 'read' },
    });
    const over = incident({ closed_at: ago(2) });
    expect(row({ looks: looks.slice(1), incidents: [over] }).group).toBe('not_checked');
    expect(row({ looks, incidents: [over] }).group).toBe('recovered');
  });
});

describe('a look the reader may ask for', () => {
  it('needs manual looks on for the reader, and a site that is not paused', () => {
    expect(row({ looks: [] })).toMatchObject({ id: site.id, mayLook: true });
    expect(row({ looks: [], options: { manualLooks: false } }).mayLook).toBe(false);
    expect(row({ looks: [], site: { paused: true } }).mayLook).toBe(false);
  });
});

describe('changed', () => {
  it('a change of the last day with no incident gets no level, and stands for one day', () => {
    const r = row({ changes: [change(23)] });
    expect(r).toMatchObject({
      group: 'changed',
      open: {
        since: ago(23),
        finding: {
          text: 'robots.txt rules for GPTBot changed: 1 rule added, 0 removed.',
          verdicts: [],
        },
      },
      told: 'Nobody. Client alerts are off.',
      // The changes page does not list a look's change yet.
      action: { label: 'Open the timeline' },
    });
    expect(row({ changes: [change(24.1)] }).group).toBe('unchanged');
  });

  it('an audit’s change opens on the changes page, with who was told and its crawler’s verdict', () => {
    const { ua, verdict } = CHECK.crawlers[0]!;
    const r = row({
      changes: [
        change(3, {
          check_id: CHECK.id,
          previous_check_id: CHECK.id,
          look_id: null,
          ua,
          notified: { channels: ['email', 'slack'], slack_channel: '#alerts', sent_at: ago(2) },
        }),
        change(4),
      ],
      routes: [{ site_id: site.id, client_key: null, enabled: true }],
    });
    expect(r.open!.finding).toMatchObject({ verdicts: [verdict] });
    expect(r.open!.finding).toHaveProperty(
      'text',
      'robots.txt rules for GPTBot changed: 1 rule added, 0 removed. And 1 more in the last day.',
    );
    expect(r.told).toBe('By email and Slack (#alerts).');
    expect(r.action).toEqual({
      label: 'Open the change',
      href: `/changes?site=${site.id}&change=${change(3).id}`,
    });
  });

  it('opens a change at its day on the Timeline where the reader has it, a look’s own too', () => {
    vi.stubEnv('V2_MONITORING_UI', '1');
    const own = change(3);
    const opened = row({ changes: [own] }).action;
    const quiet = row({ changes: [change(24 * 6)] }).action;
    vi.unstubAllEnvs();
    expect(opened).toEqual({
      label: 'Open the change',
      href: `/timeline?site=${site.id}&change=${own.id}#change-${own.id}`,
    });
    expect(quiet).toEqual({ label: 'Open the timeline', href: `/timeline?site=${site.id}` });
  });

  it('an open incident gives its level, its own words and its page', () => {
    const r = row({
      changes: [change(1)],
      incidents: [
        incident({ id: '00000000-0000-4000-8000-0000000000c2', level: 'worth_knowing' }),
        incident({ incident_deliveries: [sent('opened', 'slack', '#alerts')] }),
      ],
    });
    expect(r).toMatchObject({
      group: 'urgent',
      open: { since: ago(14), finding: { text: 'robots.txt now blocks OAI-SearchBot.' } },
      told: 'By Slack (#alerts). Client alerts are off.',
      action: {
        label: 'Open the incident',
        href: '/alerts/00000000-0000-4000-8000-0000000000c1',
      },
    });
    expect(row({ incidents: [incident({ level: 'worth_knowing' })] }).group).toBe('worth_knowing');
  });

  it('an incident with no stored parts is told by its linked change, else only as open or ended', () => {
    const bare = incident({ five_part: null });
    const said = (changes: Change[], i = bare) => {
      const r = row({ incidents: [i], changes });
      return (r.open ?? r.recovery)!.finding;
    };
    const linked = change(14, { incident_id: bare.id });
    const summary = 'robots.txt rules for GPTBot changed: 1 rule added, 0 removed.';
    expect(said([linked])).toHaveProperty('text', summary);
    expect(said([change(14)])).toHaveProperty('text', 'An incident is open on this site.');
    const over = { ...bare, closed_at: ago(2) };
    expect(said([linked], over)).toHaveProperty('text', `This has ended: ${summary}`);
    expect(said([], over)).toHaveProperty('text', 'An incident on this site has ended.');
  });

  it('links no incident page while none is served', () => {
    const r = row({
      changes: [change(1)],
      incidents: [incident()],
      options: { incidentPages: false },
    });
    expect(r.action).toEqual({ label: 'Open the timeline', href: `/changes?site=${site.id}` });
  });

  it('an incident for the record is not shown as open', () => {
    expect(row({ incidents: [incident({ level: 'for_the_record' })] }).group).toBe('unchanged');
  });

  it.each([
    [[], 'Nobody.'],
    [[sent('opened', 'email', null, 'pending')], 'Nobody yet. A message is waiting to be sent.'],
    [[sent('opened', 'email', null, 'failed')], 'Nobody. The message failed.'],
  ])('says nobody was told unless a message is recorded as sent (%#)', (deliveries, told) => {
    const r = row({ incidents: [incident({ incident_deliveries: deliveries })] });
    expect(r.told).toBe(`${told} Client alerts are off.`);
  });

  it('reads the client’s alerts from the site’s route, or its client’s', () => {
    const told = (client_key: string, enabled = true) =>
      row({
        changes: [change(1)],
        site: { client_name: ' Acme Ltd ' },
        routes: [{ site_id: null, client_key, enabled }],
      }).told;
    expect(told('acme ltd')).toBe('Nobody');
    expect(told('acme ltd', false)).toBe('Nobody. Client alerts are off.');
    expect(told('other')).toBe('Nobody. Client alerts are off.');
  });
});

describe('recovered', () => {
  const over = incident({
    closed_at: ago(2),
    incident_deliveries: [sent('opened', 'slack'), sent('recovered', 'email')],
  });

  it('an incident that ended in the last day, with what was found while it was open', () => {
    const r = row({ incidents: [over], changes: [change(2), change(14)] });
    expect(r).toMatchObject({
      group: 'recovered',
      recovery: {
        at: ago(2),
        since: ago(14),
        finding: { text: 'robots.txt allows OAI-SearchBot again.' },
      },
      told: 'By email. Client alerts are off.',
    });
  });

  it('claims no state now where the stored part does not name it', () => {
    const r = row({
      incidents: [{ ...over, five_part: { what_changed: 'The page /a is empty' } }],
    });
    expect(r.recovery!.finding).toHaveProperty('text', 'This has ended: The page /a is empty.');
  });

  it('gives way to a change found after it, and to a look that read nothing', () => {
    expect(row({ incidents: [over], changes: [change(1)] }).group).toBe('changed');
    expect(row({ incidents: [over], looks: [hourly(failed('timeout'))] }).group).toBe(
      'not_checked',
    );
  });
});
