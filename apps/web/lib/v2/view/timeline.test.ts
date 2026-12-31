/** Issue #696: the Timeline's view model. The zone is New York's, five hours behind UTC in December. */
import type { Change } from '@crawlmouse/types/v2';
import { JSDOM } from 'jsdom';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TIMELINE_COLUMNS, TimelineTable } from '../../../components/v2/shared/TimelineTable';
import { supabaseLookStore } from '../monitor/look-store';
import { looksWorld, type LooksWorld } from '../monitor/test-support/looks-world';
import type { Delivery } from '../record/read-deliveries';
import { readEvents } from '../record/read-events';
import { recordEvent } from '../record/record-event';
import {
  STRIP_DAYS,
  timelineStatus,
  timelineView,
  type TimelineCheck,
  type TimelineInput,
  type TimelineLook,
} from './timeline';

const NOW = '2026-12-27T20:00:00.000Z';
const ZONE = 'America/New_York';
const DAY_MS = 86_400_000;
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const event = (over: Partial<Change> = {}): Change => ({
  id: id(1),
  site_id: id(900),
  check_id: null,
  previous_check_id: null,
  detected_at: '2026-12-27T15:00:00.000Z',
  kind: 'changed',
  severity: null,
  subject: 'page_state',
  summary: '/a: status 200 → 404',
  where: '/a',
  pages_affected: 1,
  ua: null,
  grade_deltas: [],
  cause: null,
  fix_id: null,
  notified: null,
  source: 'daily_look',
  evidence: { class: 'simulated', pointer: '/a' },
  before: null,
  after: null,
  look_id: id(500),
  ...over,
});

const robots = (over: Partial<Change> = {}): Change =>
  event({
    subject: 'crawler_access',
    summary: 'robots.txt rules for GPTBot changed: 1 rule added, 0 removed',
    where: 'robots.txt, 15:00 UTC read',
    detected_at: '2026-12-27T15:37:00.000Z',
    ua: 'GPTBot',
    source: 'hourly_robots_read',
    evidence: { class: 'declared', pointer: '/robots.txt' },
    before: [],
    after: ['Disallow: /'],
    ...over,
  });

const look = (at: string, over: Partial<TimelineLook> = {}): TimelineLook => ({
  id: id(500),
  kind: 'daily_look',
  started_at: at,
  finished_at: at,
  outcome: 'unchanged',
  read_count: 1,
  failed_count: 0,
  crawler_access: null,
  ...over,
});

const delivery = (over: Partial<Delivery> = {}): Delivery => ({
  id: id(700),
  incident_id: id(800),
  site_id: id(900),
  account_id: id(901),
  idempotency_key: 'k',
  message_kind: 'opened',
  level: 'urgent',
  channel: 'email',
  destination_hash: 'a'.repeat(64),
  destination_label: 'you@company.com',
  status: 'sent',
  reason: null,
  attempts: 1,
  http_status: null,
  provider_message_id: null,
  error_code: null,
  next_retry_at: null,
  created_at: '2026-12-27T15:40:00.000Z',
  sent_at: '2026-12-27T15:40:00.000Z',
  updated_at: '2026-12-27T15:40:00.000Z',
  ...over,
});

const input = (over: Partial<TimelineInput> = {}): TimelineInput => ({
  events: [],
  looks: [],
  deliveries: [],
  plan: 'pro',
  zone: ZONE,
  now: NOW,
  ...over,
});
const view = (over: Partial<TimelineInput> = {}) => timelineView(input(over));

const TODAY = '2026-12-27T11:00:00.000Z';
const YESTERDAY = '2026-12-26T11:00:00.000Z';
const THURSDAY = '2026-12-24T11:00:00.000Z';

describe('the rows', () => {
  it('are one a day, newest first, with the five columns of the shared table', () => {
    const { rows } = view({
      events: [event()],
      looks: [look(TODAY, { outcome: 'changed' }), look(YESTERDAY, { id: id(501) })],
      deliveries: [delivery()],
    });
    expect(rows).toEqual([
      {
        day: 'Sun 27 Dec',
        level: 'for_the_record',
        result: 'Changed',
        changed: '/a: status 200 → 404',
        seen: ['simulated'],
        seenBy: ['Daily watch'],
        told: 'you@company.com by email at 10:40 EST',
      },
      {
        day: 'Sat 26 Dec',
        level: 'for_the_record',
        result: 'Unchanged',
        changed: 'Nothing changed',
        seen: [],
        seenBy: ['Daily watch'],
        told: 'Nothing was sent',
      },
    ]);
    const html = renderToStaticMarkup(createElement(TimelineTable, { days: rows }));
    const doc = new JSDOM(html).window.document;
    expect([...doc.querySelectorAll('thead th')].map((th) => th.textContent)).toEqual([
      ...TIMELINE_COLUMNS,
    ]);
    expect(doc.querySelectorAll('tbody tr')).toHaveLength(2);
  });

  it('group by the account’s day, not the UTC one', () => {
    // 04:30 UTC on the 27th is 23:30 on the 26th in New York.
    const late = [event({ detected_at: '2026-12-27T04:30:00.000Z' })];
    expect(view({ events: late }).rows.map((r) => [r.day, r.result])).toEqual([
      ['Sun 27 Dec', 'Not checked'],
      ['Sat 26 Dec', 'Changed'],
    ]);
    expect(view({ events: late, zone: 'UTC' }).rows.map((r) => r.day)).toEqual(['Sun 27 Dec']);
  });

  it('put a day’s changes newest first and settle one instant by id, whatever order they come in', () => {
    const events = [
      event({ id: id(3), summary: 'c' }),
      event({ id: id(2), summary: 'b' }),
      event({ id: id(9), summary: 'a', detected_at: '2026-12-27T16:00:00.000Z' }),
    ];
    for (const order of [events, [...events].reverse()]) {
      expect(view({ events: order }).rows[0]!.changed).toBe('a. b. c');
    }
  });

  it('name no day twice and skip none across a change of clocks', () => {
    const { rows } = view({
      now: '2026-11-03T04:30:00.000Z',
      looks: [look('2026-10-30T12:00:00.000Z')],
    });
    expect(rows.map((r) => r.day)).toEqual(['Mon 2 Nov', 'Sun 1 Nov', 'Sat 31 Oct', 'Fri 30 Oct']);
  });

  it('read "not checked" on a day with no look and on a day whose looks failed or were refused', () => {
    const { rows } = view({
      looks: [
        look(TODAY),
        look(YESTERDAY, { outcome: 'failed' }),
        look(YESTERDAY, { id: id(501), kind: 'manual_look', outcome: 'refused' }),
        look(THURSDAY),
      ],
    });
    expect(rows.map((r) => [r.day, r.result])).toEqual([
      ['Sun 27 Dec', 'Unchanged'],
      ['Sat 26 Dec', 'Not checked'],
      ['Fri 25 Dec', 'Not checked'],
      ['Thu 24 Dec', 'Unchanged'],
    ]);
    expect(rows[1]!.level).not.toBe(rows[0]!.level);
    expect(rows[1]!.changed).toMatch(/cannot say/);
  });

  it('are checked by one look that succeeded beside one that failed', () => {
    const looks = [look(TODAY, { outcome: 'failed' }), look(TODAY, { kind: 'manual_look' })];
    expect(view({ looks }).rows[0]!.result).toBe('Unchanged');
  });

  it('take no look at a competitor for a check of the site', () => {
    expect(view({ looks: [look(TODAY, { kind: 'rival_look' })] }).rows[0]!.result).toBe(
      'Not checked',
    );
  });

  it('say so when a look changed and its change is on no row of the day', () => {
    const row = view({ looks: [look(TODAY, { outcome: 'changed' })] }).rows[0]!;
    expect([row.result, row.changed]).toEqual([
      'Changed',
      'A look found a change that is not listed on this day',
    ]);
  });

  describe('from the hourly robots.txt reads, one row for each UTC day', () => {
    // From 19:30 on the 26th to 13:30 on the 27th, in New York.
    const hourly = (over: Partial<TimelineLook>) =>
      view({
        looks: [
          look('2026-12-27T00:30:00.000Z', {
            kind: 'hourly_robots_day',
            finished_at: '2026-12-27T18:30:00.000Z',
            read_count: 19,
            ...over,
          }),
        ],
      }).rows.map((r) => r.result);

    it.each<[string, Partial<TimelineLook>, string[]]>([
      ['every read succeeded', {}, ['Unchanged', 'Unchanged']],
      ['one failed, not the last', { failed_count: 1 }, ['Unchanged']],
      ['the last failed', { outcome: 'failed', failed_count: 1 }, ['Not checked']],
      ['no read is counted yet', { read_count: 0 }, ['Not checked']],
    ])('%s', (_what, over, results) => {
      expect(hourly(over)).toEqual(results);
    });
  });
});

describe('an hourly robots.txt row', () => {
  it('shows the hour in the account’s zone and never the stored UTC text', () => {
    const v = view({ events: [robots()] });
    expect(v.rows[0]!.changed).toBe(
      'robots.txt rules for GPTBot changed: 1 rule added, 0 removed, read at 10:37 EST',
    );
    expect(view({ events: [robots()], zone: 'Asia/Kolkata' }).rows[1]!.changed).toContain('21:07');
    expect(JSON.stringify(v)).not.toContain('UTC read');
  });
});

describe('how it was seen', () => {
  const seen = (e: Partial<Change>, looks: TimelineLook[] = []) => {
    const { seen: evidence, seenBy } = view({ events: [event(e)], looks }).rows[0]!;
    return { evidence, seenBy };
  };

  it('reads "You pressed Check now" for a manual look, whose source is null', () => {
    expect(seen({ source: null }, [look(TODAY, { kind: 'manual_look' })])).toEqual({
      evidence: ['simulated'],
      seenBy: ['You pressed Check now'],
    });
  });

  it('uses the look’s kind for any other row with no source', () => {
    expect(seen({ source: null }, [look(TODAY, { kind: 'deploy_look' })]).seenBy).toEqual([
      'Deploy check',
    ]);
  });

  it('is left out for a source with no label, and the day’s look is still named', () => {
    expect(seen({ source: 'brand_new_source' }, [look(TODAY)])).toEqual({
      evidence: [],
      seenBy: ['Daily watch'],
    });
  });

  it('names a deploy check on a day that also had a change', () => {
    const looks = [
      look(TODAY, { outcome: 'changed' }),
      look(TODAY, { id: id(501), kind: 'deploy_look' }),
    ];
    // The change's own source first, and a look of that same kind is not named twice.
    expect(seen({ source: 'daily_look' }, looks).seenBy).toEqual(['Daily watch', 'Deploy check']);
    expect(seen({ source: 'deploy_look' }, looks).seenBy).toEqual(['Deploy check', 'Daily watch']);
  });
});

describe('who was told', () => {
  const told = (over: Partial<TimelineInput>) => view(over).rows[0]!.told;
  const notified: Change['notified'] = {
    channels: ['email', 'slack'],
    slack_channel: '#seo',
    sent_at: '2026-12-27T15:05:00.000Z',
  };

  it('comes from the change’s own record', () => {
    expect(told({ events: [event({ notified })] })).toBe(
      'Sent by email and Slack #seo at 10:05 EST',
    );
  });

  it('does not say a message twice that the deliveries record', () => {
    const events = [event({ notified, incident_id: id(800) })];
    expect(told({ events, deliveries: [delivery()] })).toBe(
      'you@company.com by email at 10:40 EST; Sent by Slack #seo at 10:05 EST',
    );
  });

  it.each<[string, Partial<Delivery>]>([
    ['failed', { status: 'failed', reason: 'bounced', sent_at: null }],
    ['pending', { status: 'pending', sent_at: null }],
    ['a test', { message_kind: 'test', incident_id: null }],
    ['sent on another day', { sent_at: YESTERDAY }],
  ])('says nothing was sent when the only message is %s', (_what, over) => {
    expect(told({ events: [event()], deliveries: [delivery(over)] })).toBe('Nothing was sent');
  });

  it('gives the day the level its incident was sent at', () => {
    const events = [event({ incident_id: id(800) })];
    expect(view({ events, deliveries: [delivery()] }).rows[0]!.level).toBe('urgent');
  });
});

describe('the headline', () => {
  it('unchanged: checked today, with the last change named', () => {
    const v = view({ events: [event({ detected_at: THURSDAY })], looks: [look(TODAY)] });
    expect(v.state).toBe('unchanged');
    expect(v.head).toEqual({
      title: 'Nothing changed today.',
      body: 'The last change was on Thu 24 Dec.',
    });
  });

  it('first day: no earlier day, and it does not say unchanged when nothing was read', () => {
    const checked = view({ looks: [look(TODAY)] });
    const not = view();
    expect([checked.state, not.state]).toEqual(['first', 'first']);
    expect(checked.head.body).toBe('There is no earlier day to compare with yet.');
    expect(not.head.body).toMatch(/^Not checked yet today/);
    expect(not.rows.map((r) => r.result)).toEqual(['Not checked']);
  });

  it('not checked today: no look, or only failed ones', () => {
    for (const looks of [
      [look(YESTERDAY)],
      [look(YESTERDAY), look(TODAY, { outcome: 'failed' })],
    ]) {
      const v = view({ looks });
      expect(v.state).toBe('unchecked');
      expect(v.head).toEqual({
        title: 'Not checked today.',
        body: 'The last day checked was Sat 26 Dec.',
      });
    }
  });

  it('Free: no history, whatever is passed in, and what Pro adds', () => {
    const v = view({ plan: 'free', events: [robots()], looks: [look(TODAY)] });
    expect(v).toMatchObject({ state: 'free', rows: [], strip: [], robots: null, history: null });
    expect(v.head.body).toMatch(/^Pro .* 90 days/);
  });

  it('says a change was found on a day that has one, and not unchanged', () => {
    const v = view({ events: [event()], looks: [look(YESTERDAY)] });
    expect([v.state, v.head.title]).toEqual(['changed', '1 change was found today.']);
  });
});

describe('a site’s first full audit (issue #807)', () => {
  const CHECK = id(600);
  /** A fix the first check found: a full audit writes no source and no look. */
  const finding = (n: number, over: Partial<Change> = {}): Change =>
    event({
      id: id(n),
      check_id: CHECK,
      kind: 'opened',
      severity: 'warn',
      subject: 'orphans',
      summary: `fix ${n}`,
      source: null,
      look_id: null,
      evidence: null,
      ...over,
    });
  const later = (n: number) => finding(n, { check_id: id(601), previous_check_id: CHECK });
  const href = { timeline: '/t', incident: '/i', checkNow: '/c' };
  const says = (over: Partial<TimelineInput>) => timelineStatus(input(over), 0, href)!.sentence;

  it.each([
    [1, 'First check: 1 fix found', 'the first check found 1 fix'],
    [3, 'First check: 3 fixes found', 'the first check found 3 fixes'],
  ])('with %i found is a first check, not a change', (n, title, said) => {
    const events = Array.from({ length: n }, (_, i) => finding(i + 1));
    const v = view({ events });
    expect(v.state).toBe('first');
    expect(v.head).toEqual({ title, body: 'There is no earlier day to compare with yet.' });
    expect(v.rows).toHaveLength(1);
    expect(v.rows[0]).toMatchObject({
      result: 'First check',
      changed: events.map((e) => e.summary).join('. '),
      seenBy: ['Full audit'],
    });
    expect(says({ events })).toBe(
      `Checked today at 10:00 EST: ${said}, and nothing has changed today.`,
    );
  });

  it('groups what it found alike, and names the full audit before the day’s other looks', () => {
    const looks = [look(TODAY), look(TODAY, { id: id(501), kind: 'deploy_look' })];
    const events = [1, 2, 3].map((n) => finding(n, { summary: 'same fix' }));
    const v = view({ events, looks });
    expect(v.head.title).toBe('First check: 3 fixes found');
    expect(v.rows[0]).toMatchObject({
      result: 'First check',
      seenBy: ['Full audit', 'Daily watch', 'Deploy check'],
    });
    expect(v.rows[0]!.changedLines).toMatchObject([
      { all: { label: 'Show all 3', lines: ['same fix', 'same fix', 'same fix'] } },
    ]);
  });

  it('after days of looks alone is still a first check, and does not say no day is earlier', () => {
    const v = view({ events: [finding(1)], looks: [look(YESTERDAY)] });
    expect([v.state, v.head.title]).toEqual(['first', 'First check: 1 fix found']);
    expect(v.head.body).toBe('These are what the first check found, not changes.');
  });

  it('is not the last change on the days after it', () => {
    const v = view({
      events: [finding(1, { detected_at: THURSDAY })],
      looks: [look(TODAY)],
    });
    expect(v.head.body).toBe('No change is recorded on the days below.');
    expect(v.rows.at(-1)).toMatchObject({ day: 'Thu 24 Dec', result: 'First check' });
  });

  it('a fix a later check opens is still a change, seen by a full audit', () => {
    const v = view({ events: [later(1)] });
    expect([v.state, v.head.title]).toEqual(['changed', '1 change was found today.']);
    expect(v.rows[0]).toMatchObject({ result: 'Changed', seenBy: ['Full audit'] });
    expect(says({ events: [later(1)] })).toMatch(/something changed today/);
  });

  it('a change on the same day makes the day changed, and the findings are not counted', () => {
    const v = view({ events: [finding(1), finding(2), later(3)] });
    expect([v.state, v.head.title]).toEqual(['changed', '1 change was found today.']);
    expect(v.rows[0]!.result).toBe('Changed');
    const looked = view({
      events: [finding(1)],
      looks: [look(TODAY, { outcome: 'changed' })],
    });
    expect([looked.state, looked.head.title]).toEqual(['changed', 'A change was found today.']);
    expect(looked.rows[0]!.result).toBe('Changed');
  });

  it('a row of no check is a change, whatever it lacks', () => {
    expect(view({ events: [event({ source: null })] }).state).toBe('changed');
  });

  it('a row with a source or a look keeps its label', () => {
    const seenBy = (over: Partial<Change>, looks: TimelineLook[] = []) =>
      view({ events: [finding(1, over)], looks }).rows[0]!.seenBy;
    expect(seenBy({ source: 'deploy_look' })).toEqual(['Deploy check']);
    expect(seenBy({ source: 'brand_new_source' })).toEqual([]);
    expect(seenBy({ look_id: id(500) }, [look(TODAY, { kind: 'manual_look' })])).toEqual([
      'You pressed Check now',
    ]);
    // A look that was not read says nothing, and is not taken for a full audit.
    expect(seenBy({ look_id: id(500) })).toEqual([]);
  });
});

describe('the crawler strip', () => {
  it('is each crawler’s last 30 days, oldest first, a day not read being not checked', () => {
    const { strip } = view({
      looks: [
        look(TODAY, { crawler_access: { GPTBot: 'disallowed_by_robots', ClaudeBot: 'allowed' } }),
        look(YESTERDAY, { crawler_access: { GPTBot: 'allowed', ClaudeBot: 'not_measured' } }),
        look(THURSDAY, { outcome: 'failed' }),
        look('2026-11-20T11:00:00.000Z', { crawler_access: { OldBot: 'allowed' } }),
      ],
    });
    expect(strip.map((s) => s.crawler)).toEqual(['ClaudeBot', 'GPTBot']);
    const gpt = strip[1]!.days;
    expect(gpt).toHaveLength(STRIP_DAYS);
    expect(gpt[0]!.day).toBe('Sat 28 Nov');
    expect(gpt.slice(-4)).toEqual([
      { day: 'Thu 24 Dec', access: 'not_checked' },
      { day: 'Fri 25 Dec', access: 'not_checked' },
      { day: 'Sat 26 Dec', access: 'allowed' },
      { day: 'Sun 27 Dec', access: 'blocked' },
    ]);
    expect(strip[0]!.days.at(-2)!.access).toBe('not_checked');
  });

  it('takes the day’s last look that says', () => {
    const at = (hour: number, access: string) =>
      look(`2026-12-27T${hour}:00:00.000Z`, { crawler_access: { GPTBot: access } });
    const looks = [at(18, 'not_measured'), at(17, 'blocked'), at(12, 'allowed')];
    expect(view({ looks }).strip[0]!.days.at(-1)!.access).toBe('blocked');
  });

  it('shows what a failed look declared from robots.txt, and leaves the day not checked', () => {
    const v = view({
      looks: [look(TODAY, { outcome: 'failed', crawler_access: { GPTBot: 'blocked' } })],
    });
    expect(v.strip[0]!.days.at(-1)).toEqual({ day: 'Sun 27 Dec', access: 'blocked' });
    expect(v.rows.map((r) => r.result)).toEqual(['Not checked']);
  });

  it('takes nothing from a look at a competitor', () => {
    const rival = look(TODAY, { kind: 'rival_look', crawler_access: { GPTBot: 'blocked' } });
    expect(view({ looks: [rival] }).strip).toEqual([]);
  });

  describe('on a day no look wrote crawler access (issue #782)', () => {
    const check = (at: string | null, over: Partial<TimelineCheck> = {}): TimelineCheck => ({
      id: id(600),
      site_id: id(900),
      status: 'finished',
      finished_at: at,
      crawlers: [{ ua: 'GPTBot', verdict: 'blocked_by_ua_rule' }],
      ...over,
    });
    /** The days of one crawler that are not "not checked". */
    const said = (over: Partial<TimelineInput>, crawler = 'GPTBot') =>
      (view(over).strip.find((s) => s.crawler === crawler)?.days ?? [])
        .filter((d) => d.access !== 'not_checked')
        .map((d) => `${d.day}: ${d.access}`);

    it.each(['finished', 'partial'] as const)(
      'shows that day’s %s check, on that day alone',
      (status) => {
        const looks = [look(TODAY), look(YESTERDAY), look(THURSDAY)];
        const checks = [check(YESTERDAY, { status })];
        expect(said({ looks, checks })).toEqual(['Sat 26 Dec: blocked']);
      },
    );

    it('stays not checked with no check that day', () => {
      expect(view({ looks: [look(TODAY), look(YESTERDAY)], checks: [] }).strip).toEqual([]);
    });

    it('is counted beside the day’s looks, the worst of them all standing', () => {
      const looks = [look(TODAY, { crawler_access: { ClaudeBot: 'allowed', GPTBot: 'allowed' } })];
      const checks = [check('2026-12-27T18:00:00.000Z')];
      expect(said({ looks, checks })).toEqual(['Sun 27 Dec: blocked']);
      expect(said({ looks, checks }, 'ClaudeBot')).toEqual(['Sun 27 Dec: allowed']);
    });

    it('takes the worst of the day’s checks and the newest as the latest, in any order', () => {
      const checks = [
        check('2026-12-27T12:00:00.000Z'),
        check('2026-12-27T14:00:00.000Z', { crawlers: [{ ua: 'GPTBot', verdict: 'allowed' }] }),
        check('2026-12-27T16:00:00.000Z', {
          crawlers: [{ ua: 'GPTBot', verdict: 'not_measured' }],
        }),
      ];
      for (const order of [checks, [...checks].reverse()]) {
        expect(said({ checks: order })).toEqual(['Sun 27 Dec: blocked']);
        expect(view({ checks: order }).strip[0]!.latest).toEqual({
          day: 'Sun 27 Dec',
          access: 'allowed',
        });
      }
    });

    it('puts a check on the account’s day, not the UTC one', () => {
      // 04:59 UTC on the 27th is 23:59 on the 26th in New York.
      const at = (ts: string, zone = ZONE) => said({ checks: [check(ts)], zone });
      expect(at('2026-12-27T04:59:59.999Z')).toEqual(['Sat 26 Dec: blocked']);
      expect(at('2026-12-27T05:00:00.000Z')).toEqual(['Sun 27 Dec: blocked']);
      expect(at('2026-12-27T04:59:59.999Z', 'UTC')).toEqual(['Sun 27 Dec: blocked']);
    });

    it('reaches back to the strip’s first day and no further', () => {
      expect(said({ checks: [check('2026-11-28T05:00:00.000Z')] })).toEqual([
        'Sat 28 Nov: blocked',
      ]);
      expect(view({ checks: [check('2026-11-28T04:59:59.999Z')] }).strip).toEqual([]);
    });

    it.each<[string, TimelineCheck]>([
      ['a running check', check(null, { status: 'running' })],
      ['a failed check', check(TODAY, { status: 'failed' })],
      ['a deferred check', check(null, { status: 'deferred' })],
      ['a check with no crawler results', check(TODAY, { crawlers: [] })],
      [
        'an unknown verdict',
        check(TODAY, { crawlers: [{ ua: 'GPTBot', verdict: 'not_measured' }] }),
      ],
      [
        'a verdict of no kind we have',
        check(TODAY, { crawlers: [{ ua: 'GPTBot', verdict: 'x' }] }),
      ],
      ['results of another shape', check(TODAY, { crawlers: [null, 'GPTBot', { ua: 1 }] })],
    ])('takes nothing from %s', (_what, c) => {
      expect(view({ checks: [c] }).strip).toEqual([]);
    });

    it('changes nothing else of the Timeline within its days, and adds an older day to the rows too', () => {
      const records = { events: [event()], looks: [look(TODAY), look(YESTERDAY)] };
      const before = view(records);
      const after = view({ ...records, checks: [check(YESTERDAY)] });
      expect([before.strip.length, after.strip.length]).toEqual([0, 1]);
      // The strip, and the sentence that says whose results it holds.
      expect(after.stripStart).not.toBe(before.stripStart);
      const { strip, stripStart } = before;
      expect({ ...after, strip, stripStart }).toEqual(before);

      const older = view({ ...records, checks: [check(THURSDAY)] });
      expect(older.rows.map((r) => r.day)).toEqual([
        'Sun 27 Dec',
        'Sat 26 Dec',
        'Fri 25 Dec',
        'Thu 24 Dec',
      ]);
      expect(older.head).toEqual(before.head);
    });

    it('is not shown on Free', () => {
      expect(view({ plan: 'free', checks: [check(TODAY)] }).strip).toEqual([]);
    });
  });

  describe('when the day-by-day results start', () => {
    const ALLOWED = { crawler_access: { GPTBot: 'allowed' } };
    const NOT_STARTED =
      'There are no day-by-day results yet. They start with the first look that records crawler access.';
    const FROM_AUDITS = 'Results from full audits; daily results start with the next daily look';
    const check = (at: string): TimelineCheck => ({
      id: id(600),
      site_id: id(900),
      status: 'finished',
      finished_at: at,
      crawlers: [{ ua: 'GPTBot', verdict: 'blocked_by_ua_rule' }],
    });
    const daysOf = (v: ReturnType<typeof view>) =>
      v.strip[0]!.days.map((d) => `${d.day}: ${d.access}`);

    it('names a new site’s first recorded day, and draws no day before it', () => {
      const v = view({
        looks: [look(TODAY, ALLOWED), look(YESTERDAY, ALLOWED)],
      });
      expect(v.stripStart).toBe('Day-by-day results start on Sat 26 Dec.');
      expect(daysOf(v)).toEqual(['Sat 26 Dec: allowed', 'Sun 27 Dec: allowed']);
    });

    it('is the account’s day, not the UTC one', () => {
      const looks = [look('2026-12-27T04:59:59.999Z', ALLOWED)];
      expect(view({ looks }).stripStart).toBe('Day-by-day results start on Sat 26 Dec.');
      expect(view({ looks, zone: 'UTC' }).stripStart).toBe(
        'Day-by-day results start on Sun 27 Dec.',
      );
    });

    it('names no date where no look has a result, whatever a full check found', () => {
      const unread = look(TODAY, { crawler_access: { GPTBot: 'not_measured' } });
      expect(view().stripStart).toBe(NOT_STARTED);
      expect(view({ looks: [look(TODAY), unread] }).stripStart).toBe(NOT_STARTED);
      const v = view({ checks: [check(YESTERDAY)] });
      expect(v.stripStart).toBe(FROM_AUDITS);
      expect(daysOf(v)).toEqual(['Sat 26 Dec: blocked', 'Sun 27 Dec: not_checked']);
    });

    it('says the results are full audits’ only where the drawn grid has one', () => {
      const unread = look(TODAY, { crawler_access: { GPTBot: 'not_measured' } });
      const none = view({ looks: [unread] });
      expect(none.strip[0]!.days.every((d) => d.access === 'not_checked')).toBe(true);
      expect(none.stripStart).toBe(NOT_STARTED);
      // A look that says nothing of a crawler does not hide its own day's check.
      const audited = view({ looks: [unread], checks: [check(TODAY)] });
      expect(audited.strip[0]!.days.at(-1)!.access).toBe('blocked');
      expect(audited.stripStart).toBe(FROM_AUDITS);
      // Older than the grid's first day.
      expect(view({ checks: [check('2026-11-28T04:59:59.999Z')] }).stripStart).toBe(NOT_STARTED);
      expect(view({ looks: [unread], checks: [check(YESTERDAY)] }).stripStart).toBe(FROM_AUDITS);
      expect(view({ plan: 'free', checks: [check(TODAY)] }).stripStart).toBeNull();
    });

    it('keeps the earlier recorded days not checked, but for one with a full check', () => {
      const v = view({
        looks: [look(TODAY, ALLOWED), look(YESTERDAY), look(THURSDAY)],
        checks: [check(THURSDAY)],
      });
      expect(v.stripStart).toBe('Day-by-day results start on Sun 27 Dec.');
      const days = daysOf(v);
      expect(days).toEqual([
        'Thu 24 Dec: blocked',
        'Fri 25 Dec: not_checked',
        'Sat 26 Dec: not_checked',
        'Sun 27 Dec: allowed',
      ]);
    });

    it('goes back to a full check older than the first look', () => {
      const v = view({
        looks: [look(TODAY, ALLOWED)],
        checks: [check(THURSDAY)],
      });
      expect(daysOf(v)[0]).toBe('Thu 24 Dec: blocked');
    });

    it('is not said once the results reach the strip’s first day, nor on Free', () => {
      const from = (at: string) => view({ looks: [look(TODAY, ALLOWED), look(at, ALLOWED)] });
      expect(from('2026-11-29T11:00:00.000Z').stripStart).toBe(
        'Day-by-day results start on Sun 29 Nov.',
      );
      expect(from('2026-11-28T11:00:00.000Z').stripStart).toBeNull();
      expect(from('2026-11-20T11:00:00.000Z').stripStart).toBeNull();
      expect(view({ plan: 'free' }).stripStart).toBeNull();
    });
  });
});

describe('the days of the strip and of the rows', () => {
  const ALLOWED = { crawler_access: { GPTBot: 'allowed' } };
  const ago = (n: number) => new Date(Date.parse(TODAY) - n * DAY_MS).toISOString();
  const check = (at: string): TimelineCheck => ({
    id: id(600),
    site_id: id(900),
    status: 'finished',
    finished_at: at,
    crawlers: [{ ua: 'GPTBot', verdict: 'allowed' }],
  });

  it.each<[string, Partial<TimelineInput>, number]>([
    ['one look today', { looks: [look(TODAY, ALLOWED)] }, 1],
    ['a look yesterday', { looks: [look(TODAY, ALLOWED), look(YESTERDAY)] }, 2],
    ['a change before the first look', { events: [event({ detected_at: THURSDAY })] }, 4],
    ['a full check before the first look', { checks: [check(THURSDAY)] }, 4],
    ['a full check older than the strip', { checks: [check(ago(30))] }, 1],
    ['thirty days', { looks: [look(ago(29), ALLOWED)] }, 30],
  ])('are the same ones, by their names and their number: %s', (_what, over, days) => {
    const v = view({ ...over, looks: over.looks ?? [look(TODAY, ALLOWED)] });
    expect(v.daysShown).toBe(days);
    expect(v.strip[0]!.days.map((d) => d.day)).toEqual(v.rows.map((r) => r.day).reverse());
    expect(v.history).toContain(`Showing ${days} of 90 days.`);
  });

  it('are the newest thirty of the rows once there are more', () => {
    const v = view({ plan: 'agency', looks: [look(TODAY, ALLOWED), look(ago(44))] });
    const names = v.rows.map((r) => r.day);
    expect([names.length, v.daysShown]).toEqual([45, 45]);
    expect(v.strip[0]!.days.map((d) => d.day)).toEqual(names.slice(0, STRIP_DAYS).reverse());
  });
});

describe('crawler access read in robots.txt alone', () => {
  type Reads = [first: string, last: string];
  const at = (time: string) => `2026-12-27T${time}:00.000Z`;
  /** The hourly reads' row of the 27th, whose reads were from `from` to `to`. */
  const hourly = (from: string, to: string, gpt: { allowed?: Reads; blocked?: Reads }) =>
    look(at(from), {
      id: id(510),
      kind: 'hourly_robots_day',
      finished_at: at(to),
      read_count: 9,
      crawler_access: { GPTBot: gpt },
    });
  const daily = (time: string, access: string) =>
    look(at(time), { crawler_access: { GPTBot: access } });
  const gpt = (looks: TimelineLook[], zone = 'UTC') => {
    const [own] = view({ looks, zone }).strip;
    return {
      days: own!.days.map((d) => `${d.day}: ${d.access}`),
      latest: own!.latest && `${own!.latest.day}: ${own!.latest.access}`,
    };
  };

  it('shows a crawler shut out at one read as blocked that day, and its newest read as latest', () => {
    const opened = hourly('05:37', '09:37', {
      blocked: [at('06:37'), at('08:37')],
      allowed: [at('05:37'), at('09:37')],
    });
    expect(gpt([opened])).toEqual({
      days: ['Sun 27 Dec: blocked'],
      latest: 'Sun 27 Dec: allowed',
    });
    const shut = hourly('05:37', '08:37', {
      blocked: [at('06:37'), at('08:37')],
      allowed: [at('05:37'), at('07:37')],
    });
    expect(gpt([shut, daily('04:00', 'allowed')])).toEqual({
      days: ['Sun 27 Dec: blocked'],
      latest: 'Sun 27 Dec: blocked',
    });
  });

  it('puts each read on the account’s own day', () => {
    // 00:37 to 04:37 UTC on the 27th is the evening of the 26th in New York.
    const row = hourly('00:37', '09:37', {
      blocked: [at('01:37'), at('02:37')],
      allowed: [at('00:37'), at('09:37')],
    });
    expect(gpt([row], ZONE).days).toEqual(['Sat 26 Dec: blocked', 'Sun 27 Dec: allowed']);
  });

  it.each(['blocked', 'challenged', 'refused'])(
    'does not let "allowed" there undo a site that was measured as %s',
    (access) => {
      const yesterday = look(YESTERDAY, { crawler_access: { GPTBot: access } });
      const open = hourly('05:37', '09:37', { allowed: [at('05:37'), at('09:37')] });
      expect(gpt([yesterday, open])).toEqual({
        days: [`Sat 26 Dec: ${access}`, 'Sun 27 Dec: not_checked'],
        latest: `Sat 26 Dec: ${access}`,
      });
      // The site's own newer answer does.
      expect(gpt([yesterday, open, daily('07:00', 'allowed')]).latest).toBe('Sun 27 Dec: allowed');
    },
  );

  it('ends a measured block that robots.txt was read to make', () => {
    const row = hourly('05:37', '09:37', {
      blocked: [at('05:37'), at('06:37')],
      allowed: [at('07:37'), at('09:37')],
    });
    expect(gpt([row, daily('07:00', 'disallowed_by_robots')])).toEqual({
      days: ['Sun 27 Dec: blocked'],
      latest: 'Sun 27 Dec: allowed',
    });
  });

  it('reads as not checked where the record has another shape', () => {
    const odd = look(TODAY, { crawler_access: { GPTBot: { blocked: 'yes' }, X: 'allowed' } });
    expect(gpt([odd])).toEqual({ days: ['Sun 27 Dec: not_checked'], latest: null });
  });
});

describe('sentences alike in one day', () => {
  /** `n` robots.txt changes an hour apart, the last at 14:37 in New York. */
  const flips = (n: number, over: (i: number) => Partial<Change> = () => ({})) =>
    Array.from({ length: n }, (_, i) =>
      robots({
        id: id(100 + i),
        detected_at: new Date(Date.parse('2026-12-27T19:37:00.000Z') - i * 3_600_000).toISOString(),
        summary: 'robots.txt rules for GPTBot changed: 1 rule added, 1 removed',
        ...over(i),
      }),
    );
  const today = (events: Change[]) => view({ events }).rows[0]!;

  it('are one, with the original ones listed under it', () => {
    const row = today(flips(5));
    const text =
      'robots.txt rules for GPTBot changed 5 times: 1 rule added, 1 removed each time, last read at 14:37 EST';
    expect(row.changed).toBe(text);
    expect(row.changedLines).toEqual([
      {
        text,
        all: {
          label: 'Show all 5',
          lines: [14, 13, 12, 11, 10].map(
            (h) =>
              `robots.txt rules for GPTBot changed: 1 rule added, 1 removed, read at ${h}:37 EST`,
          ),
        },
      },
    ]);
  });

  it('leave their counts out where these differ', () => {
    const row = today(
      flips(3, (i) =>
        i === 1 ? { summary: 'robots.txt rules for GPTBot changed: 2 rules added, 0 removed' } : {},
      ),
    );
    expect(row.changed).toBe('robots.txt rules for GPTBot changed 3 times, last read at 14:37 EST');
  });

  it('stay as they are when they are two, or of two crawlers', () => {
    const line = 'robots.txt rules for GPTBot changed: 1 rule added, 1 removed, read at';
    const two = today(flips(2));
    expect(two.changed).toBe(`${line} 14:37 EST. ${line} 13:37 EST`);
    expect(two.changedLines).toBeUndefined();
    const both = today(
      flips(4, (i) =>
        i % 2 ? { summary: 'robots.txt rules for ClaudeBot changed: 1 rule added, 1 removed' } : {},
      ),
    );
    expect(both.changedLines).toBeUndefined();
  });

  it('keep their place among the day’s other changes', () => {
    const page = event({ id: id(2), detected_at: '2026-12-27T19:00:00.000Z' });
    const older = event({ id: id(3), summary: '/b', detected_at: '2026-12-27T12:00:00.000Z' });
    const lines = today([...flips(3), page, older]).changedLines!;
    expect(lines.map((l) => l.all?.label ?? l.text)).toEqual([
      'Show all 3',
      '/a: status 200 → 404',
      '/b',
    ]);
  });

  it('are one for a change of another kind too', () => {
    expect(today([1, 2, 3].map((n) => event({ id: id(n) }))).changed).toBe(
      '/a: status 200 → 404, 3 times, last read at 10:00 EST',
    );
  });

  it('do not change how many changes the headline counts', () => {
    expect(view({ events: flips(7) }).head.title).toBe('7 changes were found today.');
  });

  describe('of who was told', () => {
    const told = (deliveries: Delivery[], events = [event()]) => {
      const { told: text, toldLines } = view({ events, deliveries }).rows[0]!;
      return { text, toldLines };
    };
    const sent = (n: number, over: Partial<Delivery> = {}) =>
      Array.from({ length: n }, (_, i) =>
        delivery({ id: id(700 + i), sent_at: `2026-12-27T1${i}:39:00.000Z`, ...over }),
      );

    it('are one for each address and channel', () => {
      const slack = delivery({ id: id(790), channel: 'slack', destination_label: '#seo' });
      const { text, toldLines } = told([...sent(5), slack]);
      expect(text).toBe(
        'you@company.com by email, 5 times, last at 09:39 EST; #seo by Slack at 10:40 EST',
      );
      expect(toldLines![0]!.all).toMatchObject({
        label: 'Show all 5',
        lines: expect.arrayContaining(['you@company.com by email at 05:39 EST']),
      });
      expect(toldLines![1]).toEqual({ text: '#seo by Slack at 10:40 EST' });
    });

    it('stay as they are when they are two', () => {
      const { text, toldLines } = told(sent(2));
      expect(text).toBe(
        'you@company.com by email at 05:39 EST; you@company.com by email at 06:39 EST',
      );
      expect(toldLines).toBeUndefined();
    });

    it('count a message that told of several changes once', () => {
      const notified: Change['notified'] = {
        channels: ['email'],
        slack_channel: null,
        sent_at: '2026-12-27T15:05:00.000Z',
      };
      const events = [1, 2, 3].map((n) => event({ id: id(n), summary: `/${n}`, notified }));
      expect(told([], events)).toEqual({
        text: 'Sent by email at 10:05 EST',
        toldLines: undefined,
      });
    });
  });
});

describe('robots.txt before and after', () => {
  const diff = { removed: ['Allow: /'], added: ['Disallow: /old'] };
  const cause = { text: 'robots.txt changed', changed_at: null, diff };

  it('quotes the newest change’s own lines, for each crawler it was found for', () => {
    const v = view({
      events: [
        robots({ id: id(1), cause }),
        robots({ id: id(2), ua: 'ClaudeBot', before: ['Allow: /b'] }),
        robots({ id: id(3), detected_at: YESTERDAY }),
        event({ id: id(4), detected_at: '2026-12-27T19:00:00.000Z', before: ['x'] }),
      ],
    });
    expect(v.robots).toEqual({
      day: 'Sun 27 Dec',
      at: '10:37 EST',
      level: 'for_the_record',
      changes: [
        { key: id(1), crawler: 'GPTBot', before: [], after: ['Disallow: /'] },
        { key: id(2), crawler: 'ClaudeBot', before: ['Allow: /b'], after: ['Disallow: /'] },
      ],
    });
  });

  it('is worth the most any of its changes is', () => {
    const v = view({
      events: [robots({ id: id(1) }), robots({ id: id(2), incident_id: id(800) })],
      deliveries: [delivery()],
    });
    expect(v.robots!.level).toBe('urgent');
  });

  it('falls back to the cause’s diff only when both are absent', () => {
    const lines = (over: Partial<Change>) =>
      view({ events: [robots({ cause, ...over })] }).robots!.changes[0];
    expect(lines({ before: null, after: null })).toMatchObject({
      before: ['Allow: /'],
      after: ['Disallow: /old'],
    });
    expect(lines({ before: undefined, after: undefined })).toMatchObject({ after: diff.added });
    expect(lines({ before: null, after: ['x'] })).toMatchObject({ before: [], after: ['x'] });
  });

  it('is absent when no robots.txt change is in the rows', () => {
    expect(view({ events: [event()] }).robots).toBeNull();
  });
});

describe('text from the site', () => {
  it.each(['<script>alert(1)</script>', '<img src=x onerror=alert(1)>', 'javascript:alert(1)'])(
    'stays plain text: %s',
    (text) => {
      const v = view({ events: [robots({ summary: text, before: [text], after: [text] })] });
      expect(v.robots!.changes[0]).toMatchObject({ before: [text], after: [text] });
      expect(v.rows[0]!.changed).toBe(`${text}, read at 10:37 EST`);
      const html = renderToStaticMarkup(createElement(TimelineTable, { days: v.rows }));
      const doc = new JSDOM(html).window.document;
      expect(doc.querySelectorAll('script, img, a')).toHaveLength(0);
      expect(doc.body.textContent).toContain(text);
    },
  );
});

describe('the status line', () => {
  const href = { timeline: '/t', incident: '/i', checkNow: '/c' };
  const line = (over: Partial<TimelineInput>, open = 0) => timelineStatus(input(over), open, href);

  it('says unchanged, an open incident or not checked, each with its one way on', () => {
    expect(line({ looks: [look(TODAY)] })).toEqual({
      state: 'unchanged',
      sentence: 'Checked today at 06:00 EST, and nothing has changed today.',
      action: { label: 'Open the timeline', href: '/t' },
    });
    expect(line({ looks: [look(TODAY)] }, 1)).toEqual({
      state: 'urgent',
      sentence: '1 incident is open.',
      action: { label: 'Open the incident', href: '/i' },
    });
    expect(line({ looks: [look(YESTERDAY), look(TODAY, { outcome: 'refused' })] })).toEqual({
      state: 'unchecked',
      sentence: 'Not checked today, so we cannot say whether anything changed.',
      action: { label: 'Check now', href: '/c' },
    });
  });

  it('does not say unchanged on a day with a change and no incident', () => {
    expect(line({ events: [event()] })!.sentence).toBe(
      'Checked today at 10:00 EST: something changed today, and no incident is open.',
    );
  });

  it('is absent on Free', () => {
    expect(line({ plan: 'free' }, 1)).toBeNull();
  });
});

describe('the history, through what readEvents returns', () => {
  let w: LooksWorld;
  let lookId: string;
  const now = new Date(NOW);
  beforeEach(async () => {
    w = await looksWorld();
    lookId = await supabaseLookStore(w.sb).openManual(w.siteId, NOW);
  }, 120_000);
  afterEach(async () => {
    await w?.db.close();
  });

  const found = (ms: number, where: string) =>
    recordEvent(w.sb, {
      siteId: w.siteId,
      lookId,
      source: 'daily_look',
      detectedAt: new Date(ms).toISOString(),
      subject: 'page_state',
      summary: where,
      where,
      pagesAffected: 1,
      ua: null,
      cause: null,
    });
  /** A look at the edge and one just past it, beside the events there. */
  const at = async (plan: TimelineInput['plan'], edge: number) =>
    view({
      plan,
      events: await readEvents(w.sb, w.siteId, now),
      looks: [edge, edge - DAY_MS].map((t) => look(new Date(t).toISOString())),
    });

  it('is 90 days on Pro', async () => {
    const edge = now.getTime() - 90 * DAY_MS;
    await found(edge, 'at the edge');
    await found(edge - 1, 'older');
    const v = await at('pro', edge);
    expect(v.rows.at(-1)).toMatchObject({ day: 'Mon 28 Sept', changed: 'at the edge' });
    expect(v.history).toBe('Showing 90 of 90 days. Pro keeps 90 days.');
    expect(view({ looks: [look(TODAY), look(YESTERDAY)] }).history).toBe(
      'Showing 2 of 90 days. Pro keeps 90 days.',
    );
  });

  it('is 12 months on Agency, each day named once', async () => {
    await w.tier('agency');
    const edge = Date.parse('2025-12-27T20:00:00.000Z');
    await found(edge, 'at the edge');
    await found(edge - 1, 'older');
    const v = await at('agency', edge);
    expect(v.rows).toHaveLength(366);
    expect(new Set(v.rows.map((r) => r.day)).size).toBe(366);
    expect(v.rows.at(-1)).toMatchObject({ day: 'Sat 27 Dec', changed: 'at the edge' });
    expect(v.history).toBe('Showing 366 days. Agency keeps 12 months.');
  });

  it('is none on Free, which gets the Free state', async () => {
    await found(now.getTime(), 'now');
    await w.tier('free');
    expect(await readEvents(w.sb, w.siteId, now)).toEqual([]);
    expect((await at('free', now.getTime())).state).toBe('free');
  });
});
