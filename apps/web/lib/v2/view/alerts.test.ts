/**
 * Alerts (Final-Alerts) against values worked out by hand from bad-site at its as_of (Fri 30 Oct
 * 10:05Z, 06:05 in Indiana). Five changes were notified (D4): three on example-outfitter.com's
 * weekly check c…06 and one on nahltech.com's c…0c, all sent 10:03Z; one on the staging site's
 * deploy check c…29, sent to Slack only on Tue 27 Oct 18:13:20Z.
 */
import { describe, expect, it } from 'vitest';
import {
  ACCOUNT_VIEWERS,
  CLEAN_VIEWER,
} from '../../../app/(v2-preview)/v2-preview/_preview/accounts';
import { fixture } from '../fixtures';
import { ALL_SHOWN } from '../features';
import { alertsView } from './alerts';

const bad = fixture('bad-site');
const BAD = 'a0000000-0000-4000-8000-000000000001';
const home = () => alertsView(bad, { accountId: BAD, now: bad.as_of });

describe('Alerts, the header', () => {
  it('counts the emails by message, not by row, and names the one open block with a fix', () => {
    // Messages: outfitter × c…06 (email + Slack), nahltech × c…0c (email), staging × c…29 (Slack).
    // The account began 25 Oct 02:41Z, Sat 24 Oct 22:41 in Indiana.
    expect(home().header.line).toBe(
      '2 emails since 24 Oct, one per site per check that found something · last Fri 30 Oct 06:03 EDT · 1 open: Claude-SearchBot blocked',
    );
  });

  it('opens that fix as its one orange action', () => {
    expect(home().header.actions).toEqual([
      expect.objectContaining({
        label: 'Open the Claude-SearchBot fix',
        href: '/audit/c0000000-0000-4000-8000-000000000006/fix/f0000000-0000-4000-8000-000000000000',
        primary: true,
      }),
    ]);
  });
});

describe('Alerts, Fired (D4)', () => {
  it('lists one row per notified change, newest first, grouped by site and check', () => {
    const rows = home().fired.rows;
    expect(
      rows.map((r) => [r.key.slice(-3), r.when, r.site, r.pill.label, r.pill.state, r.what, r.to]),
    ).toEqual([
      [
        '001',
        'Fri 30 Oct 06:03 EDT',
        'example-outfitter.com',
        'crawler blocked',
        'bad',
        'Claude-SearchBot, all pages · robots.txt changed Thu 19:40 EDT',
        'email, #seo',
      ],
      [
        '002',
        'Fri 30 Oct 06:03 EDT',
        'example-outfitter.com',
        'crawler blocked',
        'bad',
        'ClaudeBot, all pages · robots.txt changed Thu 19:40 EDT',
        'email, #seo',
      ],
      [
        '003',
        'Fri 30 Oct 06:03 EDT',
        'example-outfitter.com',
        'grade moved',
        'bad',
        'AI readability D 41 → F 22',
        'email, #seo',
      ],
      [
        '005',
        'Fri 30 Oct 06:03 EDT',
        'nahltech.com',
        'resolved',
        'ok',
        '3 orphan pages now linked · SEO +5',
        'email',
      ],
      [
        '006',
        'Tue 27 Oct 14:13 EDT',
        'staging.example-outfitter.dev',
        'deploy audited',
        'ok',
        'no change to either grade',
        '#seo',
      ],
    ]);
    // Each row opens its fix when it has one, else its check, named so (Q1 note 209).
    expect(rows.map((r) => [r.open.label, r.open.href])).toEqual([
      [
        'Open the fix',
        '/audit/c0000000-0000-4000-8000-000000000006/fix/f0000000-0000-4000-8000-000000000000',
      ],
      ['Open the check', '/audit/c0000000-0000-4000-8000-000000000006'],
      ['Open the check', '/audit/c0000000-0000-4000-8000-000000000006'],
      [
        'Open the fix',
        '/audit/c0000000-0000-4000-8000-00000000000c/fix/f0000000-0000-4000-8000-000000000014',
      ],
      ['Open the check', '/audit/c0000000-0000-4000-8000-000000000029'],
    ]);
  });

  it('words its footnote from the messages: two emails, one carrying three rows, and the Slack one', () => {
    expect(home().fired.foot).toBe(
      'One email per site per check that found something: Fri 06:03 EDT sent two, one for example-outfitter.com carrying three rows and one for nahltech.com. The staging deploy went to Slack only.',
    );
    expect(home().fired.sub).toBe(
      'Everything that was sent, newest first. One email per site per check that found something, from alerts@crawlmouse.com.',
    );
  });

  it('lists nothing sent after now: at 10:02:30Z the morning’s mail has not gone out', () => {
    const early = alertsView(bad, { accountId: BAD, now: '2026-10-30T10:02:30Z' });
    expect(early.fired.rows.map((r) => r.key.slice(-3))).toEqual(['006']);
    expect(early.header.line).toBe(
      'No emails since 24 Oct; one Slack message, last Tue 27 Oct 14:13 EDT',
    );
    expect(early.header.actions).toEqual([]);
  });
});

describe('Alerts, where they go and the rules', () => {
  it('names a failed last alert on the Slack line, in plain words and with no address (note 027)', () => {
    const v = alertsView(bad, { accountId: BAD, now: bad.as_of }, ALL_SHOWN, {
      code: 'slack_410',
      at: '2026-12-02T14:26:24.842Z',
    });
    const row = v.channels.rows.find((r) => r.label === 'Slack')!;
    expect([row.value, row.data, row.scope, row.fault]).toEqual([
      'Last alert did not arrive: Slack says the channel was archived.',
      false,
      null,
      'failed',
    ]);
    // Without one, the line is the workspace, as before.
    expect(home().channels.rows.find((r) => r.label === 'Slack')!.value).toBe('Nahl · #seo');
  });

  it('reads the address, the change-note preference and the Slack workspace from the account', () => {
    // d1/research/v2-alerts.html: a label, the value with its reach, and an action naming its target.
    expect(
      home().channels.rows.map((r) => [
        r.label,
        r.value,
        r.scope,
        r.fault,
        r.action?.label ?? null,
      ]),
    ).toEqual([
      ['Email', 'you@company.com', 'every site', null, 'Change the email'],
      ['Slack', 'Nahl · #seo', 'every site', null, 'Change the channel'],
      ['Slack channel per site', 'Set on each site’s page', null, null, 'Open a site'],
    ]);
    expect(home().channels.sub).toBe('For you; each seat sets its own');
    expect(home().channels.rows[1]!.action!.href).toBe('/settings/integrations');
    expect(home().channels.rows[2]!.action!.href).toBe(
      '/sites/50000000-0000-4000-8000-000000000001',
    );
    expect(home().channels.foot).toBe(
      'Slack is Pro. When the 14 days end, email alerts continue on Free for the first site.',
    );
  });

  it('lists the account’s rules with a switch each, posting to the account rules route', () => {
    const r = home().rules;
    expect(r.rows.map((x) => [x.label, x.on])).toEqual([
      ['A crawler becomes blocked', true],
      ['Text without JavaScript drops more than 10 points', true],
      ['A grade moves a full letter', true],
      ['New orphan pages', true],
      ['A fix you marked done regresses', true],
      ['Any change at all, including content', false],
    ]);
    expect(r.rows[0]!.toggle).toMatchObject({
      href: '/api/alert-rules',
      fields: { _method: 'PUT', rule: '70000000-0000-4000-8000-000000000001' },
    });
    expect(r.foot).toBe(
      'Each site can override these on its own page. Quiet by default: the last rule is off. On Fri, 17 pages changed content; no alert carried it.',
    );
  });

  it('gives a developer’s seat the rules’ states in words and no switch; an account manager’s has them', () => {
    const owner = bad.seats.find((s) => s.role === 'owner')!;
    const seated = (role: 'developer' | 'account_manager') => {
      const seat = { ...owner, id: '50000000-0000-4000-8000-0000000000d1', role };
      const d = { ...bad, seats: [...bad.seats, seat] };
      return alertsView(d, { accountId: BAD, seatId: seat.id, now: bad.as_of }).rules.rows;
    };
    expect(seated('developer').map((x) => [x.toggle, x.state])).toEqual([
      [null, 'On'],
      [null, 'On'],
      [null, 'On'],
      [null, 'On'],
      [null, 'On'],
      [null, 'Off'],
    ]);
    expect(seated('account_manager').map((x) => x.toggle?.href)).toEqual(
      Array.from({ length: 6 }, () => '/api/alert-rules'),
    );
  });

  it('sends a developer nowhere for Slack: Integrations is a 404 for them', () => {
    const owner = bad.seats.find((s) => s.role === 'owner')!;
    const row = (role: 'developer' | 'account_manager') => {
      const seat = { ...owner, id: '50000000-0000-4000-8000-0000000000d1', role };
      const d = { ...bad, seats: [...bad.seats, seat] };
      return alertsView(d, { accountId: BAD, seatId: seat.id, now: bad.as_of }).channels.rows.find(
        (r) => r.label === 'Slack',
      )!;
    };
    expect(row('developer').action).toBeNull();
    expect([row('account_manager').action!.label, row('account_manager').action!.href]).toEqual([
      'Change the channel',
      '/settings/integrations',
    ]);
  });

  it('says when each rule last sent, from its stored fire, and "Not sent yet" only when none is stored', () => {
    const rows = home().rules.rows;
    expect(rows.map((r) => [r.label, r.sub])).toEqual([
      ['A crawler becomes blocked', 'Last sent Fri 30 Oct 06:03 EDT'],
      ['Text without JavaScript drops more than 10 points', 'Not sent yet'],
      ['A grade moves a full letter', 'Last sent Fri 30 Oct 06:03 EDT'],
      ['New orphan pages', 'Not sent yet'],
      ['A fix you marked done regresses', 'Not sent yet'],
      ['Any change at all, including content', 'Not sent yet'],
    ]);
    // A stored fire later than now is blanked by viewAt; an earlier send cannot be seen, so the row
    // says nothing rather than "Not sent yet" (Q1 note 210).
    const later = {
      ...bad,
      alert_rules: bad.alert_rules.map((r, i) =>
        i === 3
          ? { ...r, last_fired_at: '2099-01-01T00:00:00.000Z', last_fired_check_id: r.id }
          : r,
      ),
    };
    expect(alertsView(later, { accountId: BAD, now: bad.as_of }).rules.rows[3]!.sub).toBeNull();
    expect(home().rules.sub).toBe('Email and Slack · every site');
  });
});

describe('Alerts, on the stand-in Free account (clean-site)', () => {
  const free = () => alertsView(fixture('clean-site'), CLEAN_VIEWER);

  it('has nothing sent, no rules, no orange action, and Slack as a Pro feature', () => {
    const v = free();
    expect(v.header.line).toBe('No alerts sent yet.');
    expect(v.header.actions).toEqual([]);
    expect(v.fired.rows).toEqual([]);
    expect(v.fired.empty).toBe(
      'Nothing has been sent yet. A check that finds a change your rules cover sends one email per site.',
    );
    expect(v.rules.rows).toEqual([]);
    expect(v.rules.empty).toBe('No alert rules yet.');
    expect(
      v.channels.rows.map((r) => [r.label, r.value, r.scope, r.action?.label ?? null]),
    ).toEqual([
      ['Email', 'owner@trailhead.example', 'every site', 'Change the email'],
      ['Slack', 'on Pro', null, null],
      ['Slack channel per site', 'Set on each site’s page', null, 'Open a site'],
    ]);
    expect(v.channels.foot).toBe('Slack is Pro. On Free, email alerts cover the first site.');
  });
});

describe('Alerts, a site notified at two checks', () => {
  it('sends one message per check, not one per site', () => {
    // bad-site with the first audit's change (7, c…01) notified by email too: example-outfitter.com
    // then has two notified checks, c…01 and c…06, which are two messages, not one.
    const d = {
      ...bad,
      changes: bad.changes.map((c) =>
        c.id === '90000000-0000-4000-8000-000000000007'
          ? {
              ...c,
              notified: {
                channels: ['email' as const],
                slack_channel: null,
                sent_at: '2026-10-25T02:35:00Z',
              },
            }
          : c,
      ),
    };
    const v = alertsView(d, { accountId: BAD, now: bad.as_of });
    expect(v.fired.messages.map((m) => [m.host, m.checkId.slice(-3), m.rows.length])).toEqual([
      ['example-outfitter.com', '006', 3],
      ['nahltech.com', '00c', 1],
      ['staging.example-outfitter.dev', '029', 1],
      ['example-outfitter.com', '001', 1],
    ]);
    expect(v.header.line).toMatch(/^3 emails since /);
  });
});

describe('Alerts, an opened change that is not a block', () => {
  it('keeps the shape its severity gives it: Northwind’s text drop is ▲, not ■', () => {
    const v = alertsView(fixture('challenged-site'), ACCOUNT_VIEWERS.withheld());
    const row = v.fired.rows.find((r) => r.pill.label === 'opened')!;
    expect(row.pill).toEqual({ label: 'opened', state: 'warn' });
  });
});

describe('Alerts, which values are data', () => {
  it('sets the address and the workspace in the data face, “on Pro” and “in Integrations” not', () => {
    expect(home().channels.rows.map((r) => r.data)).toEqual([true, true, false]);
    expect(
      alertsView(fixture('clean-site'), CLEAN_VIEWER).channels.rows.map((r) => r.data),
    ).toEqual([true, false, false]);
  });
});

describe('Alerts as d1/research/v2-alerts.html draws it (r5)', () => {
  it('heads the page with the newest alert: what it said, where it went, and its open fix', () => {
    const v = home();
    const band = v.band!;
    expect(band.eyebrow).toBe('Fri 30 Oct 2026 · 06:03 EDT');
    expect(band.title).toBe(
      'We alerted you: Claude-SearchBot is now blocked on example-outfitter.com.',
    );
    expect(band.lead).toBe('It went to your email and Slack #seo. Its fix is still open.');
    expect(band.verdicts).toEqual(['disallowed_by_robots']);
    expect(band.action).toEqual(v.header.actions[0]);
    expect(band.facts).toEqual({
      title: 'That alert',
      rows: [
        { label: 'To', value: 'email and Slack #seo', note: null },
        // The rules whose stored last fire is this message's check.
        {
          label: 'Rule',
          value: 'A crawler becomes blocked · A grade moves a full letter',
          note: null,
        },
        { label: 'It carried', value: '3 changes', note: 'crawler blocked ×2, grade moved' },
        {
          label: 'Fix',
          value: 'Fix 00 · open',
          note: 'Remove the Claude-SearchBot block from robots.txt',
        },
      ],
    });
  });

  it('names no rule when none stored this check as its last fire: the site instead, never a guess', () => {
    // Both rules fired at this check and again at a later one: their stored fire is the later check.
    const d = {
      ...bad,
      alert_rules: bad.alert_rules.map((r) =>
        r.last_fired_check_id
          ? { ...r, last_fired_check_id: 'c0000000-0000-4000-8000-0000000000ff' }
          : r,
      ),
    };
    const rows = alertsView(d, { accountId: BAD, now: bad.as_of }).band!.facts.rows;
    expect(rows.map((r) => r.label)).toEqual(['To', 'Site', 'It carried', 'Fix']);
    expect(rows[1]!.value).toBe('example-outfitter.com');
  });

  it('heads each sent message with its time, its site and where it went', () => {
    expect(home().fired.title).toBe('Sent');
    expect(home().fired.messages.map((m) => m.label)).toEqual([
      'Fri 30 Oct 06:03 EDT · example-outfitter.com · to email and Slack #seo',
      'Fri 30 Oct 06:03 EDT · nahltech.com · to email',
      'Tue 27 Oct 14:13 EDT · staging.example-outfitter.dev · to Slack #seo',
    ]);
  });

  it('has no band before anything is sent', () => {
    const early = alertsView(bad, { accountId: BAD, now: '2026-10-25T03:00:00Z' });
    expect(early.fired.messages).toHaveLength(0);
    expect(early.band).toBeNull();
  });
});
