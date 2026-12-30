/**
 * Issue #697: who an incident's messages go to, once each, and the daily cap, over the shipped stores and
 * a PostgREST stand-in over PGlite. Mail and Slack are local (test-support/delivery-world.ts).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Call } from '../../../__tests__/helpers/postgrest-pglite';
import { hashMailAddress } from '../mail/address-hash';
import { htmlTargets } from '../mail/templates/inspect';
import { incidentAlertTemplate } from '../mail/templates/incident-alert';
import { incidentRecoveryTemplate } from '../mail/templates/incident-recovery';
import { recordSighting } from './confirm-read';
import { buildFiveParts, type FiveParts, type SeenSource } from './five-parts';
import {
  incidentDelivery,
  incidentDeliveryDeps,
  incidentLinks,
  INCIDENT_PAGE_READY,
  type IncidentDeliveryDeps,
} from './incident-delivery';
import type { CauseKey } from './incident-engine';
import type { WebhookPayload } from './incident-functions';
import { incidentStore } from './incidents-store';
import { engineOn } from './look-wiring';
import {
  deliveryWorld,
  MANAGER,
  ON,
  OWNER,
  PEPPER,
  SLACK_URL,
  type DeliveryWorld,
} from './test-support/delivery-world';
import { HOST } from './test-support/looks-world';

let w: DeliveryWorld;
beforeAll(async () => {
  w = await deliveryWorld();
}, 120_000);
beforeEach(() => w.fresh());
afterAll(async () => {
  await w?.db.close();
});

const PARTS = buildFiveParts({
  what_changed: 'Googlebot is blocked by robots.txt',
  where: '/',
  likely_cause: 'robots.txt now says "Disallow: /" for Googlebot',
  next_step: 'Remove the robots.txt rule that disallows Googlebot',
  what_tested: 'robots.txt, for Googlebot on /, twice, two minutes apart',
});
const BLOCKED: CauseKey = ['blocked', 'robots', ['Googlebot']];
const textLoss = (path: string): CauseKey => ['text', null, 300, path];
const EVERYONE = ['sent email', 'sent email', 'sent slack'];

const store = (accountId = w.accountId) => incidentStore({ env: ON, engineOn }, w.sb, accountId);
const at = () => new Date(w.clock).toISOString();
const wait = (minutes: number) => {
  w.clock += minutes * 60_000;
};

/** An urgent incident, opened now by its confirm read. */
async function open(
  key: CauseKey = BLOCKED,
  parts: FiveParts = PARTS,
  siteId = w.siteId,
  source: SeenSource | null = 'hourly_robots_read',
) {
  const cause = { site_id: siteId, cause_key: JSON.stringify(key), level: 'urgent' as const };
  const seen = new Date(w.clock - 120_000).toISOString();
  const answer = await store().confirmed(
    recordSighting(cause, '/', seen),
    { at: at(), timed_out: false, status: 200, sees_condition: true },
    parts,
    source,
  );
  if (answer.outcome !== 'confirmed' || answer.answer.step !== 'open') throw new Error('not open');
  return answer.answer.incident.id;
}
/** Text lost on this many pages: distinct urgent incidents of one site. */
async function openMany(count: number, siteId = w.siteId) {
  const ids: string[] = [];
  for (let n = 1; n <= count; n++) ids.push(await open(textLoss(`/page-${n}`), PARTS, siteId));
  return ids;
}
const messages = () => w.mails.length + w.posts.length;
const rowCount = async () => (await w.rows(`select id from public.incident_deliveries`)).length;

describe('an urgent incident', () => {
  it('is told at once by every channel set for the site, one email per recipient', async () => {
    // 03:00 at the account: there are no quiet hours.
    await w.rows(`update public.accounts set timezone = 'America/Los_Angeles'`);
    w.clock = Date.parse('2026-12-01T11:00:00.000Z');
    const id = await open();
    expect(await w.deliver(id)).toEqual({ sent: 3, failed: 0, suppressed: 0, again: null });
    expect(w.mails.map((m) => m.to).sort()).toEqual([MANAGER, OWNER]);
    expect(w.posts.map((p) => p.url)).toEqual([SLACK_URL]);
    expect(w.mails[0]!.text).toContain('03:00 PST');
    expect(w.posts[0]!.text).toContain('03:00 PST');

    const rows = await w.rows(`select * from public.incident_deliveries order by channel`);
    for (const r of rows) {
      expect(r).toMatchObject({
        incident_id: id,
        site_id: w.siteId,
        account_id: w.accountId,
        message_kind: 'opened',
        level: 'urgent',
        status: 'sent',
        attempts: 1,
      });
    }
    expect(rows.map((r) => [r.destination_label, r.provider_message_id])).toEqual([
      [expect.stringMatching(/^[om]…@example\.test$/), 'mem_1'],
      [expect.stringMatching(/^[om]…@example\.test$/), 'mem_1'],
      ['Slack', null],
    ]);
    const stored = JSON.stringify(rows);
    for (const secret of [OWNER, MANAGER, 'hooks.slack.com']) expect(stored).not.toContain(secret);
    // It is alert mail: the existing kind, with the seat's one-click unsubscribe.
    expect(await w.rows(`select distinct kind from public.email_sends`)).toEqual([
      { kind: 'alert' },
    ]);
    expect(w.mails[0]!.headers['List-Unsubscribe']).toContain('/api/unsubscribe?t=');
  });

  it('links to the incident and its two confirmations, with no token', async () => {
    const id = await open();
    await w.deliver(id);
    const wanted = [
      `https://crawlmouse.com/alerts/${id}`,
      `https://crawlmouse.com/alerts/${id}?confirm=acknowledge`,
      `https://crawlmouse.com/alerts/${id}?confirm=intended`,
    ];
    expect(Object.values(incidentLinks(id))).toEqual(wanted);
    for (const mail of w.mails) {
      expect(
        htmlTargets(mail.html)
          .filter((u) => u.includes(id))
          .sort(),
      ).toEqual(wanted);
    }
    expect(w.posts[0]!.text.match(/https:\S+/g)).toEqual(wanted);
  });

  it('is told only by the channels its rules name, the site’s own rule before the account’s', async () => {
    await w.rows(`update public.alert_rules set channels = '{email}'`);
    await w.deliver(await open());
    expect([w.mails.length, w.posts.length]).toEqual([2, 0]);

    await w.rows(`update public.alert_rules set enabled = false`);
    await w.rows(
      `insert into public.alert_rules (account_id, site_id, kind, enabled, channels)
       values ($1, $2, 'crawler_blocked', true, '{slack}')`,
      [w.accountId, w.siteId],
    );
    await w.deliver(await open(textLoss('/a')));
    expect([w.mails.length, w.posts.length]).toEqual([2, 1]);

    await w.rows(`update public.alert_rules set enabled = false`);
    const nobody = await open(textLoss('/b'));
    expect(await w.deliver(nobody)).toEqual({ sent: 0, failed: 0, suppressed: 0, again: null });
    expect(await w.told(nobody)).toEqual([]);
  });

  it.each(['worth_knowing', 'for_the_record'] as const)(
    'of level %s is not: no message and no delivery row',
    async (level) => {
      const cause = { site_id: w.siteId, cause_key: '["fix","f"]', level };
      const answer = await store().sighted(cause, at(), PARTS);
      if (answer.step !== 'open') throw new Error('not open');
      expect(await w.deliver(answer.incident.id)).toEqual({ skip: 'not_at_once' });
      await store().recover(answer.incident.id, at());
      expect(await w.deliver(answer.incident.id)).toEqual({ skip: 'not_at_once' });
      expect([messages(), await rowCount()]).toEqual([0, 0]);
    },
  );
});

describe('a recovery', () => {
  it('goes to everyone who was told, and to nobody else', async () => {
    await w.rows(`update public.seats set alert_channels = '{}' where id = $1`, [w.managerSeat]);
    const id = await open();
    await w.deliver(id);
    expect(w.mails.map((m) => m.to)).toEqual([OWNER]);
    // A seat that joins the alerts later was not told, and Slack is no longer set for the site.
    await w.rows(`update public.seats set alert_channels = '{email}'`);
    await w.rows(`update public.alert_rules set channels = '{email}'`);
    wait(72);
    await store().recover(id, at());
    expect(await w.deliver(id)).toEqual({ sent: 2, failed: 0, suppressed: 0, again: null });
    expect(w.mails.map((m) => m.to)).toEqual([OWNER, OWNER]);
    expect(w.mails[1]!.subject).toBe(`Googlebot is allowed again on ${HOST}, after 1 h 12 min`);
    expect(w.posts[1]!.text).toContain('It lasted 1 h 12 min');
    expect(w.posts[1]!.text).not.toContain('confirm=');
    expect(await w.told(id, 'recovered')).toEqual(['sent email', 'sent slack']);
  });

  it('goes only to destinations with a sent row', async () => {
    w.slackStatus = 404;
    const id = await open();
    expect(await w.deliver(id)).toMatchObject({ sent: 2, failed: 1, again: null });
    w.slackStatus = 200;
    await store().recover(id, at());
    expect(await w.deliver(id)).toMatchObject({ sent: 2 });
    expect(w.posts).toHaveLength(1);
    expect(await w.told(id, 'recovered')).toEqual(['sent email', 'sent email']);
  });

  it('is not sent when nobody was told', async () => {
    const id = await open();
    await store().recover(id, at());
    expect(await w.deliver(id)).toEqual({ sent: 0, failed: 0, suppressed: 0, again: null });
    expect([messages(), await rowCount()]).toEqual([0, 0]);
  });

  it.each(['accept', 'supersede'] as const)('is not sent after %s', async (how) => {
    const id = await open();
    await w.deliver(id);
    if (how === 'accept') await store().accept(id, { seatId: w.seatId, at: at() });
    else await store().supersede(id, at());
    expect(await w.deliver(id)).toEqual({ skip: 'closed' });
    expect(messages()).toBe(3);
    expect(await w.told(id, 'recovered')).toEqual([]);
  });

  it('leaves out who has since unsubscribed, and says so in the row', async () => {
    const id = await open();
    await w.deliver(id);
    await w.rows(`select public.unsubscribe_seat($1, 'alerts')`, [w.managerSeat]);
    await store().recover(id, at());
    expect(await w.deliver(id)).toMatchObject({ sent: 2, suppressed: 1 });
    expect(w.mails.map((m) => m.to).filter((to) => to === MANAGER)).toHaveLength(1);
    expect(await w.told(id, 'recovered')).toContain('suppressed recipient_gone email');
  });

  it('waits for an urgent message that is still on its way', async () => {
    const id = await open();
    let recovery: unknown;
    w.onSend = async () => {
      w.onSend = async () => undefined;
      await store().recover(id, at());
      recovery = await w.deliver(id);
    };
    await w.deliver(id);
    expect(recovery).toEqual({
      sent: 0,
      failed: 0,
      suppressed: 0,
      again: '2026-12-01T10:03:00.000Z',
    });
    wait(1);
    expect(await w.deliver(id)).toMatchObject({ sent: 1, again: null });
    expect(await w.told(id, 'recovered')).toHaveLength(1);
  });
});

describe('one incident state', () => {
  it('delivered twice, or by several at once, sends nothing twice', async () => {
    const id = await open();
    await Promise.all([w.deliver(id), w.deliver(id), w.deliver(id)]);
    expect(await w.deliver(id)).toEqual({ sent: 0, failed: 0, suppressed: 0, again: null });
    expect(messages()).toBe(3);
    expect(await w.told(id)).toEqual(EVERYONE);

    await store().recover(id, at());
    await Promise.all([w.deliver(id), w.deliver(id), w.deliver(id)]);
    await w.deliver(id);
    expect(messages()).toBe(6);
    expect(await w.told(id, 'recovered')).toEqual(EVERYONE);
  });

  it('is tried again only where it failed for the moment, once that is due', async () => {
    w.mailAnswer = { ok: false, code: 'resend_500', retryable: true };
    const id = await open();
    expect(await w.deliver(id)).toEqual({
      sent: 1,
      failed: 2,
      suppressed: 0,
      again: '2026-12-01T10:05:00.000Z',
    });
    expect(await w.told(id)).toContain('failed send_retrying email');
    w.mailAnswer = { ok: true, providerId: 'mem_2' };
    expect(await w.deliver(id)).toEqual({
      sent: 0,
      failed: 0,
      suppressed: 0,
      again: '2026-12-01T10:05:00.000Z',
    });
    wait(3);
    expect(await w.deliver(id)).toMatchObject({ sent: 2, again: null });
    expect(w.posts).toHaveLength(1);
    expect(await w.told(id)).toEqual(EVERYONE);
  });

  it.each([
    [503, 'failed slack_503 slack', '2026-12-01T10:05:00.000Z'],
    [404, 'failed slack_404 slack', null],
    // Slack may have posted it before the answer was lost.
    [null, 'failed network slack', null],
  ])('a Slack answer of %s is stored as %s, due again at %s', async (status, row, again) => {
    w.slackStatus = status;
    const id = await open();
    expect(await w.deliver(id)).toMatchObject({ sent: 2, failed: 1, again });
    expect(await w.told(id)).toContain(row);
  });

  it('is not retried once the incident ended', async () => {
    w.slackStatus = 503;
    const id = await open();
    await w.deliver(id);
    w.slackStatus = 200;
    wait(5);
    await store().recover(id, at());
    await w.deliver(id);
    expect(w.posts).toHaveLength(1);
    expect(await w.told(id)).toContain('failed slack_503 slack');
  });

  it('a destination that throws stops no other, and the caller hears of it', async () => {
    const id = await open();
    const deps = w.deps();
    const postSlack = async () => {
      throw new Error('no such answer');
    };
    const resolveDestinations: IncidentDeliveryDeps['delivery']['resolveDestinations'] = async (
      ...of
    ) => (await deps.delivery.resolveDestinations(...of)).reverse();
    const delivery = { ...deps.delivery, resolveDestinations };
    await expect(w.deliver(id, { postSlack, delivery })).rejects.toThrow('no such answer');
    expect(w.mails).toHaveLength(2);
  });

  it('mails nobody whose address bounced or complained', async () => {
    await w.rows(`insert into public.email_suppressions values ($1, 'complaint', now(), now())`, [
      hashMailAddress(PEPPER, MANAGER),
    ]);
    const id = await open();
    expect(await w.deliver(id)).toMatchObject({ sent: 2, failed: 1, again: null });
    expect(w.mails.map((m) => m.to)).toEqual([OWNER]);
    expect(await w.told(id)).toContain('failed address_suppressed email');
  });
});

describe('how it was seen (issue #705)', () => {
  const from = (source: SeenSource | null) => open(BLOCKED, PARTS, w.siteId, source);
  const seenIn = (text: string) => /How it was seen: (.*)/.exec(text)?.[1] ?? null;
  const told = () => [...w.mails, ...w.posts].map((m) => seenIn(m.text));

  it('is the stored source, in each urgent message and in its retry', async () => {
    w.mailAnswer = { ok: false, code: 'resend_500', retryable: true };
    w.slackStatus = 503;
    const id = await from('manual_look');
    expect(await w.deliver(id)).toMatchObject({ sent: 0, failed: 3 });
    w.mailAnswer = { ok: true, providerId: 'mem_2' };
    w.slackStatus = 200;
    wait(3);
    expect(await w.deliver(id)).toMatchObject({ sent: 3, failed: 0 });
    // Both tries of three messages.
    expect(told()).toEqual(Array(6).fill('You pressed Check now'));
    for (const mail of w.mails) expect(mail.html).toContain('>You pressed Check now</p>');
    expect(JSON.stringify([w.mails, w.posts])).not.toContain('manual_look');
  });

  it('is the stored source when it recovers; the approved recovery email has no such line', async () => {
    const id = await from('daily_look');
    await w.deliver(id);
    w.mails = [];
    w.posts = [];
    await store().recover(id, at());
    await w.deliver(id);
    expect(w.posts.map((p) => seenIn(p.text))).toEqual(['Daily watch']);
    expect(w.mails.map((m) => seenIn(m.text))).toEqual([null, null]);
  });

  it.each<[string, SeenSource | null, string | undefined, string | null]>([
    ['the stored one, whatever the caller passes', 'daily_look', 'rival_look', 'Daily watch'],
    ['the caller’s, for a row that stored none', null, 'rival_look', 'Competitor check'],
    ['left out when neither says', null, undefined, null],
    ['left out for a value with no label', null, 'weekly_look', null],
  ])('is %s', async (_what, stored, passed, label) => {
    const id = await from(stored);
    await incidentDelivery(w.deps()).deliver(w.accountId, id, passed);
    expect(told()).toEqual([label, label, label]);
    expect(JSON.stringify([w.mails, w.posts])).not.toContain('weekly_look');
  });
});

describe('who gets nothing', () => {
  const nothing = async (id: string, skip: string) => {
    expect(await w.deliver(id)).toEqual({ skip });
    expect([messages(), await rowCount()]).toEqual([0, 0]);
  };

  it('a downgraded account', async () => {
    const id = await open();
    await w.tier('free');
    await nothing(id, 'free');
  });

  it('an account downgraded between two messages: the tier is read again for each', async () => {
    const id = await open();
    w.onSend = () => w.tier('free');
    expect(await w.deliver(id)).toEqual({ skip: 'free' });
    expect(messages()).toBe(1);
  });

  it('a removed site', async () => {
    const id = await open();
    await w.rows(`update public.sites set removed_at = now() where id = $1`, [w.siteId]);
    await nothing(id, 'not_found');
  });

  it('an account marked for deletion', async () => {
    const id = await open();
    await w.rows(
      `update public.accounts
          set deletion_confirmed_at = now(), purge_after = now() + interval '7 days'
        where id = $1`,
      [w.accountId],
    );
    await nothing(id, 'not_watched');
  });

  it('an unsubscribed recipient', async () => {
    await w.rows(`select public.unsubscribe_seat($1, 'alerts')`, [w.managerSeat]);
    await w.deliver(await open());
    expect(w.mails.map((m) => m.to)).toEqual([OWNER]);
  });

  it('another account', async () => {
    const id = await open();
    const theirs = await incidentDelivery(w.deps()).deliver(w.other.accountId, id);
    expect(theirs).toEqual({ skip: 'not_found' });
    expect([messages(), await rowCount()]).toEqual([0, 0]);
  });
});

describe('the switches', () => {
  it.each<[string, Record<string, string>]>([
    ['both unset', {}],
    ['on for looks alone', { V2_MONITORING_ENGINE: '1' }],
    ['on for incidents alone', { V2_INCIDENT_ALERTS: '1' }],
    ['another value', { ...ON, V2_INCIDENT_ALERTS: 'true' }],
    [
      'in preview for somebody else',
      {
        ...ON,
        V2_INCIDENT_ALERTS: 'preview',
        V2_SPRINT_PREVIEW_USERS: '00000000-0000-4000-8000-000000000001',
      },
    ],
  ])('%s: nothing is sent or stored', async (_what, off) => {
    const id = await open();
    w.env = off;
    expect(await w.deliver(id)).toEqual({ skip: 'off' });
    expect([messages(), await rowCount()]).toEqual([0, 0]);
  });

  it('are on in preview for the accounts of the users named', async () => {
    const id = await open();
    w.env = { ...ON, V2_MONITORING_ENGINE: 'preview', V2_SPRINT_PREVIEW_USERS: w.userId };
    expect(await w.deliver(id)).toMatchObject({ sent: 3 });
  });

  it('ask nothing of the database while off for everyone', async () => {
    const log: Call[][] = [];
    w.env = {};
    const off = incidentDelivery(w.deps({}, w.client({ log })));
    expect(await off.deliver(w.accountId, w.siteId)).toEqual({ skip: 'off' });
    expect(log).toEqual([]);
  });

  it('turned off after a message left: no other follows', async () => {
    const id = await open();
    let on = true;
    w.onSend = async () => void (on = false);
    expect(await w.deliver(id, { on: async () => on })).toEqual({ skip: 'off' });
    expect(messages()).toBe(1);
  });

  it('turned off between the claim and the send: the claimed message stays, unsent', async () => {
    const id = await open();
    const deps = w.deps();
    let on = true;
    const claims = (accountId: string) => {
      const real = deps.store(accountId);
      const claim: typeof real.claim = async (...args) => {
        const answer = await real.claim(...args);
        on = false;
        return answer;
      };
      return { ...real, claim };
    };
    expect(await w.deliver(id, { on: async () => on, store: claims })).toEqual({ skip: 'off' });
    expect(messages()).toBe(0);
    // Nobody can say it was not sent, so it is not tried again.
    expect(await w.deliver(id)).toMatchObject({ sent: 2 });
    expect(await w.told(id)).toContain('pending email');
  });
});

describe('the incident page', () => {
  it('does not answer the links yet, so production’s wiring sends nothing', async () => {
    const id = await open();
    expect(INCIDENT_PAGE_READY).toBe(false);
    const deps = incidentDeliveryDeps(ON, w.sb, engineOn);
    expect(deps.pageReady).toBe(false);
    expect(await incidentDelivery(deps).deliver(w.accountId, id)).toEqual({
      skip: 'no_incident_page',
    });
    expect(await rowCount()).toBe(0);
  });

  it('a mail that does not link to the incident is not sent', async () => {
    const another = '00000000-0000-4000-8000-000000000001';
    const templates: IncidentDeliveryDeps['templates'] = {
      opened: (i) => incidentAlertTemplate({ ...i, incidentId: another }),
      recovered: (i) => incidentRecoveryTemplate({ ...i, incidentId: another }),
    };
    const id = await open();
    expect(await w.deliver(id, { templates })).toMatchObject({ sent: 1, failed: 2, again: null });
    expect(w.mails).toEqual([]);
    expect(await w.told(id)).toContain('failed send_nothing_to_send email');
  });
});

describe('a webhook', () => {
  const HOOK = {
    channel: 'webhook',
    destination_hash: 'c'.repeat(64),
    destination_label: 'hooks.lab.crawlmouse.com',
  } as const;
  const resolveDestinations = async () => [HOOK];

  it('is left alone, with no row, while no sender is connected', async () => {
    const id = await open();
    const { sendWebhook } = w.deps().delivery;
    const delivery = { resolveDestinations, sendWebhook };
    expect(await w.deliver(id, { delivery })).toMatchObject({ sent: 0, failed: 0 });
    expect(await rowCount()).toBe(0);
  });

  it('is told once it opens and once it ends when one is', async () => {
    const sendWebhook = vi.fn(async (_to: unknown, _payload: WebhookPayload) => undefined);
    const id = await open();
    const over = { delivery: { resolveDestinations, sendWebhook } };
    await w.deliver(id, over);
    await w.deliver(id, over);
    await store().recover(id, at());
    await w.deliver(id, over);
    await w.deliver(id, over);
    expect(sendWebhook.mock.calls.map(([, p]) => [p.incident.close_reason, p.seen])).toEqual([
      [null, 'Hourly robots.txt read'],
      ['recovered', 'Hourly robots.txt read'],
    ]);
  });
});

describe('X1: text the site wrote', () => {
  const HOSTILE = [
    '<script>alert(1)</script>',
    '<img src=x onerror=alert(1)>',
    '<a href="javascript:alert(1)">fix</a>',
    '<!channel> <!here> <@U123> <https://evil.example|your site>',
    'one\r\nBcc: victim@example.test\nCrawlmouse: Recovered',
  ].join(' ');
  const path = `/${HOSTILE}`;
  const parts = buildFiveParts({
    what_changed: `The page titled "${HOSTILE}" lost most of its text`,
    where: path,
    likely_cause: `robots.txt now says "Disallow: ${HOSTILE}"`,
    next_step: HOSTILE,
    what_tested: HOSTILE,
  });

  it('is text in the email, the subject and Slack, and a string in a webhook’s JSON', async () => {
    const bodies: string[] = [];
    const deps = w.deps();
    const hook = {
      channel: 'webhook',
      destination_hash: 'd'.repeat(64),
      destination_label: null,
    } as const;
    const delivery: IncidentDeliveryDeps['delivery'] = {
      resolveDestinations: async (...of) => [
        ...(await deps.delivery.resolveDestinations(...of)),
        hook,
      ],
      sendWebhook: async (_to, payload) => void bodies.push(JSON.stringify(payload)),
    };
    const id = await open(textLoss(path), parts);
    await w.deliver(id, { delivery });
    await store().recover(id, at());
    await w.deliver(id, { delivery });
    expect([w.mails.length, w.posts.length, bodies.length]).toEqual([4, 2, 2]);

    for (const mail of w.mails) {
      expect(mail.html).not.toMatch(/<script|<img src=x|onerror=alert\(1\)>|<!channel/i);
      expect(mail.html).toContain('&lt;script&gt;');
      // Our pages, and the layout's own footer.
      for (const url of htmlTargets(mail.html)) {
        expect(url).toMatch(/^https:\/\/(crawlmouse\.com\/|nahltech\.com$)/);
      }
      expect(mail.subject).not.toMatch(/[\r\n]/);
      expect(mail.text).not.toMatch(/^Bcc:/m);
      expect(Object.keys(mail.headers)).toEqual(['List-Unsubscribe', 'List-Unsubscribe-Post']);
    }
    for (const { text } of w.posts) {
      expect(text).not.toMatch(/[<>]/);
      expect(text).toContain('&lt;!channel&gt;');
      expect(text).not.toMatch(/^Bcc:/m);
      expect(text.match(/^Crawlmouse:/gm)).toHaveLength(1);
    }
    for (const body of bodies) {
      expect(JSON.parse(body).incident.five_part).toEqual(parts);
      expect(body).not.toMatch(/[\r\n]/);
    }
  });
});

describe('X6: three urgent incidents a site a UTC day', () => {
  const HELD = [
    'suppressed daily_cap email',
    'suppressed daily_cap email',
    'suppressed daily_cap slack',
  ];
  const summary = async (ids: string[]) => {
    const out: string[] = [];
    for (const id of ids) {
      const rows = await w.told(id);
      out.push(
        rows.join() === EVERYONE.join() ? 'told' : rows.join() === HELD.join() ? 'held' : '?',
      );
    }
    return out;
  };

  it('tells the first three by every channel, and stores the rest as suppressed', async () => {
    const ids = await openMany(6);
    for (const id of ids) await w.deliver(id);
    expect(await summary(ids)).toEqual(['told', 'told', 'told', 'held', 'held', 'held']);
    expect(messages()).toBe(9);
    // Held for good: neither another call nor another day sends them.
    wait(24 * 60);
    for (const id of ids) {
      expect(await w.deliver(id)).toEqual({ sent: 0, failed: 0, suppressed: 0, again: null });
    }
    expect(messages()).toBe(9);
    const { incidents } = await store().incidents({ siteIds: [w.siteId] });
    expect(incidents.map((i) => i.id).sort()).toEqual([...ids].sort());
  });

  it('holds when incidents are delivered at once, each by more than one run', async () => {
    const ids = await openMany(7);
    await Promise.all([...ids, ...ids].map((id) => w.deliver(id)));
    const all = await summary(ids);
    expect(all.filter((x) => x === 'told')).toHaveLength(3);
    expect(all.filter((x) => x === 'held')).toHaveLength(4);
    expect(messages()).toBe(9);
  });

  it('counts each site apart, and starts again at 00:00 UTC', async () => {
    w.clock = Date.parse('2026-12-01T23:59:00.000Z');
    const first = await openMany(4);
    for (const id of first) await w.deliver(id);
    expect(await summary(first)).toEqual(['told', 'told', 'told', 'held']);

    const site = await w.addSite('two.lab.crawlmouse.com');
    const elsewhere = await openMany(4, site);
    for (const id of elsewhere) await w.deliver(id);
    expect(await summary(elsewhere)).toEqual(['told', 'told', 'told', 'held']);

    w.clock = Date.parse('2026-12-02T00:00:00.000Z');
    const next: string[] = [];
    for (const n of [1, 2, 3, 4]) next.push(await open(textLoss(`/next-${n}`)));
    for (const id of next) await w.deliver(id);
    expect(await summary(next)).toEqual(['told', 'told', 'told', 'held']);
  });

  it('does not count an incident nobody is set to hear of', async () => {
    await w.rows(`update public.alert_rules set enabled = false`);
    for (const id of await openMany(3)) await w.deliver(id);
    await w.rows(`update public.alert_rules set enabled = true`);
    const id = await open(textLoss('/later'));
    expect(await w.deliver(id)).toMatchObject({ sent: 3 });
  });

  it('does not limit recoveries: who was told hears of it, and a held incident ends quietly', async () => {
    const ids = await openMany(5);
    for (const id of ids) await w.deliver(id);
    w.mails = [];
    w.posts = [];
    for (const id of ids) {
      await store().recover(id, at());
      await w.deliver(id);
    }
    expect([w.mails.length, w.posts.length]).toEqual([6, 3]);
    for (const [n, id] of ids.entries()) {
      expect(await w.told(id, 'recovered')).toEqual(n < 3 ? EVERYONE : []);
    }
  });
});
