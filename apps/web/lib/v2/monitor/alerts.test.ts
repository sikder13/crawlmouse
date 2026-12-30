/**
 * alertFn's work (D5) over in-memory ports: what is skipped, one email per recipient seat with its
 * List-Unsubscribe, one Slack message per check, the record per channel, and the rule that neither an
 * address nor the webhook URL leaves in a record, a log line, an event or an error.
 */
import { describe, expect, it } from 'vitest';
import type { Claim, MailLedger } from '../mail/ledger';
import { MailRetry } from '../mail/send';
import type { MailTransport } from '../mail/transport';
import type { OutgoingMail } from '../mail/types';
import {
  deliverAlert,
  heldRules,
  emailDestinationHash,
  NO_DESTINATION,
  planAlert,
  slackDestinationHash,
  SlackRetry,
  type AlertContext,
  type AlertData,
  type AlertDeps,
  type Delivery,
  type StoredChange,
} from './alerts';
import type { SlackResult } from './slack';
import { ALERT_RETRIES } from '../../../../../inngest/alerts';

const ACCOUNT = 'a0000000-0000-4000-8000-000000000001';
const SITE = '50000000-0000-4000-8000-000000000001';
const CHECK = 'c0000000-0000-4000-8000-000000000002';
const SEAT_1 = 'e0000000-0000-4000-8000-000000000001';
const SEAT_2 = 'e0000000-0000-4000-8000-000000000002';
const RULE_BLOCK = '70000000-0000-4000-8000-000000000001';
const RULE_ANY = '70000000-0000-4000-8000-000000000006';
const PEPPER = 'p'.repeat(40);
const SECRET = 's'.repeat(40);
const HOOK = 'https://hooks.slack.com/services/T0000/B0000/topSecretTokenXYZ';
const ADDRESSES = ['owner@agency.example', 'second@agency.example'];
const NOW = new Date('2026-11-13T11:00:00.000Z');

const block: StoredChange = {
  id: '90000000-0000-4000-8000-000000000001',
  site_id: SITE,
  check_id: CHECK,
  kind: 'opened',
  subject: 'crawler_access',
  severity: 'bad',
  summary: 'GPTBot: allowed → disallowed by robots.txt',
  where: 'robots.txt',
  pages_affected: 40,
  ua: 'GPTBot',
  fix_id: null,
  grade_deltas: [],
};
const content: StoredChange = {
  ...block,
  id: '90000000-0000-4000-8000-000000000002',
  kind: 'changed',
  subject: 'content',
  severity: null,
  summary: '3 pages changed content',
  where: '/blog/*',
  ua: null,
};

function context(o: Partial<AlertContext> = {}): AlertContext {
  return {
    checkId: CHECK,
    siteId: SITE,
    accountId: ACCOUNT,
    siteRemoved: false,
    accountMarked: false,
    previousCheckId: 'c0000000-0000-4000-8000-000000000001',
    firstCheck: false,
    finished: true,
    host: 'shop.example',
    slackChannel: '#seo',
    finishedAt: '2026-11-13T10:58:00.000Z',
    zone: 'UTC',
    ...o,
  };
}

const data = (o: Partial<AlertData> = {}): AlertData => ({
  changes: [block, content],
  rules: [
    {
      id: RULE_BLOCK,
      site_id: null,
      kind: 'crawler_blocked',
      enabled: true,
      threshold_points: null,
      channels: ['email', 'slack'],
    },
    {
      id: RULE_ANY,
      site_id: null,
      kind: 'any_change',
      enabled: true,
      threshold_points: null,
      channels: ['email'],
    },
  ],
  verdicts: { now: { GPTBot: 'disallowed_by_robots' }, before: { GPTBot: 'allowed' } },
  textShare: { before: null, now: null },
  fixEvents: [],
  ...o,
});

/**
 * The ledger's rule from claim_email_send (migration 028, section A), without its two-minute lease:
 * a sent key is done, a key that failed three times is exhausted, otherwise the next attempt goes.
 */
function memoryLedger(): MailLedger & {
  rows: Map<string, string>;
  attempts: Map<string, number>;
  ids: Map<string, string | null>;
} {
  const rows = new Map<string, string>();
  const attempts = new Map<string, number>();
  const ids = new Map<string, string | null>();
  return {
    rows,
    attempts,
    ids,
    async claim(c): Promise<Claim> {
      const s = rows.get(c.key);
      if (s === 'sent') return { outcome: 'done' };
      const n = attempts.get(c.key) ?? 0;
      if (n >= 3) return { outcome: 'exhausted' };
      rows.set(c.key, 'sending');
      attempts.set(c.key, n + 1);
      return { outcome: 'go', attempt: n + 1 };
    },
    async finish(f) {
      rows.set(f.key, f.status);
      if (f.status === 'sent') ids.set(f.key, f.providerId);
      return true;
    },
  };
}

function harness(
  o: {
    ctx?: AlertContext | null;
    data?: AlertData;
    slackUrl?: string | null;
    slack?: SlackResult;
    linkSecret?: string | null;
    recipients?: { seatId: string; email: string }[];
    transport?: MailTransport;
    /** How many of the first `record` calls throw, as a database that is down for a moment. */
    recordFailures?: number;
  } = {},
) {
  const sent: OutgoingMail[] = [];
  const records: Delivery[] = [];
  const logs: unknown[] = [];
  const captures: unknown[] = [];
  const posts: { url: string; text: string }[] = [];
  const slackRows = new Map<string, string>();
  /** Every argument the Slack ledger was given: what slack_sends would hold. */
  const ledgerCalls: unknown[][] = [];
  const reads: string[] = [];
  const ledger = memoryLedger();
  let recordFailures = o.recordFailures ?? 0;
  const transport: MailTransport = o.transport ?? {
    async send(m) {
      sent.push(m);
      return { ok: true, providerId: `p${sent.length}` };
    },
  };
  const deps: AlertDeps = {
    store: {
      context: async () => (o.ctx === undefined ? context() : o.ctx),
      seedDefaultRules: async (accountId) => {
        reads.push(`seed:${accountId}`);
      },
      data: async () => {
        reads.push('data');
        return o.data ?? data();
      },
      emailRecipients: async (accountId, siteId) => {
        reads.push(`recipients:${accountId}:${siteId}`);
        return (
          o.recipients ?? [
            { seatId: SEAT_1, email: ADDRESSES[0]! },
            { seatId: SEAT_2, email: ADDRESSES[1]! },
          ]
        );
      },
      // email_sends as the ledger left it: the provider's id of a key that was sent.
      emailProviderId: async (key) =>
        ledger.rows.get(key) === 'sent' ? (ledger.ids.get(key) ?? null) : null,
      slackUrl: async () => (o.slackUrl === undefined ? HOOK : o.slackUrl),
      claimSlack: async (...args) => {
        ledgerCalls.push(['claimSlack', ...args]);
        const [key] = args;
        if (slackRows.get(key) === 'sent') return { outcome: 'done' };
        slackRows.set(key, 'sending');
        return { outcome: 'go', attempt: 1 };
      },
      finishSlack: async (...args) => {
        ledgerCalls.push(['finishSlack', ...args]);
        const [key, status] = args;
        slackRows.set(key, status);
      },
      record: async (d) => {
        if (recordFailures > 0) {
          recordFailures--;
          throw new Error('record_alert_delivery: 57P01');
        }
        records.push(d);
      },
    },
    mail: {
      ledger,
      transport,
      pepper: PEPPER,
      now: () => NOW,
      log: (event, fields) => logs.push({ event, fields }),
    },
    linkSecret: o.linkSecret === undefined ? SECRET : o.linkSecret,
    unsubscribeLinks: (_s, seat) => ({
      page: `https://crawlmouse.com/unsubscribe?t=${seat}`,
      oneClick: `https://crawlmouse.com/api/unsubscribe?t=${seat}`,
    }),
    postSlack: async (url, text) => {
      posts.push({ url, text });
      return o.slack ?? { ok: true };
    },
    capture: async (accountId, properties) => {
      captures.push({ accountId, properties });
    },
    log: (event, fields) => logs.push({ event, fields }),
    now: () => NOW,
  };
  return { deps, sent, records, logs, captures, posts, slackRows, ledgerCalls, ledger, reads };
}

/**
 * Everything the work let out, but the transport's own message and the Slack POST: the records, the
 * log lines, the events, and every argument given to the Slack ledger (its key and error code).
 */
const leaked = (h: ReturnType<typeof harness>, extra: unknown[] = []) =>
  JSON.stringify([h.records, h.logs, h.captures, h.ledgerCalls, ...extra]);

describe('what alerts nothing', () => {
  it.each<[string, AlertContext | null, string]>([
    ['no such check', null, 'no_check'],
    ['a check still running', context({ finished: false }), 'not_finished'],
    ['an audit nobody kept', context({ accountId: null }), 'unkept'],
    ['a removed site', context({ siteRemoved: true }), 'unkept'],
    ['an account marked for deletion', context({ accountMarked: true }), 'marked'],
    ['a site’s first check', context({ firstCheck: true }), 'first_check'],
  ])('%s', async (_, ctx, skip) => {
    const h = harness({ ctx });
    expect(await planAlert(h.deps, CHECK)).toEqual({ skip });
    expect(await deliverAlert(h.deps, CHECK, 'email')).toEqual({ status: 'none' });
    expect(await deliverAlert(h.deps, CHECK, 'slack')).toEqual({ status: 'none' });
    expect([h.sent, h.posts, h.records]).toEqual([[], [], []]);
  });

  it('a check whose changes fire no rule', async () => {
    const h = harness({ data: data({ changes: [] }) });
    expect(await planAlert(h.deps, CHECK)).toEqual({ skip: 'nothing_fired' });
  });

  it('a rule whose feature is marked coming sends nothing, though it is stored on', async () => {
    const h = harness();
    expect(await planAlert(h.deps, CHECK)).not.toHaveProperty('skip');
    const off = { ...h.deps, ruleOff: () => true };
    expect(await planAlert(off, CHECK)).toEqual({ skip: 'nothing_fired' });
    await deliverAlert(off, CHECK, 'email');
    expect(h.sent).toEqual([]);
  });

  it('seeds the account’s default rules before it reads them (Q13)', async () => {
    const h = harness();
    await planAlert(h.deps, CHECK);
    expect(h.reads.slice(0, 2)).toEqual([`seed:${ACCOUNT}`, 'data']);
  });

  it('plans the channels the firing rules name', async () => {
    expect(await planAlert(harness().deps, CHECK)).toEqual({
      fired: 2,
      channels: ['email', 'slack'],
      // Owner rule R4: the crawler-access change waits for a second read; the content change does not.
      confirm: [block.id],
    });
  });
});

describe('email (D5, D7)', () => {
  it('carries an opened change’s fix as a link to the fix page, through the send', async () => {
    const FIX = 'f0000000-0000-4000-8000-0000000000aa';
    const h = harness({ data: data({ changes: [{ ...block, fix_id: FIX }, content] }) });
    expect(await deliverAlert(h.deps, CHECK, 'email')).toEqual({ status: 'sent', reason: null });
    expect(h.sent[0]!.html).toContain(`https://crawlmouse.com/audit/${CHECK}/fix/${FIX}`);
    expect(h.sent[0]!.text).toContain(
      `Open the fix: https://crawlmouse.com/audit/${CHECK}/fix/${FIX}`,
    );
  });

  it('sends one message per recipient seat, keyed by check and seat, with that seat’s unsubscribe', async () => {
    const h = harness();
    expect(await deliverAlert(h.deps, CHECK, 'email')).toEqual({ status: 'sent', reason: null });
    expect(h.sent.map((m) => [m.to, m.idempotencyKey, m.headers['List-Unsubscribe']])).toEqual([
      [
        ADDRESSES[0],
        `alert:${CHECK}:email:${SEAT_1}`,
        `<https://crawlmouse.com/api/unsubscribe?t=${SEAT_1}>`,
      ],
      [
        ADDRESSES[1],
        `alert:${CHECK}:email:${SEAT_2}`,
        `<https://crawlmouse.com/api/unsubscribe?t=${SEAT_2}>`,
      ],
    ]);
    expect(h.sent[0]!.headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
    expect(h.sent[0]!.subject).toBe('shop.example: 2 changes, 1 problem');
  });

  it('names the rules that sent the email, and when a fix found again was marked done (F-254)', async () => {
    const FIX = 'f0000000-0000-4000-8000-000000000001';
    const regressed: StoredChange = {
      ...block,
      id: '90000000-0000-4000-8000-000000000003',
      subject: 'orphans',
      severity: 'warn',
      summary: '3 orphan pages',
      where: '/blog/*',
      ua: null,
      fix_id: FIX,
    };
    const h = harness({
      data: data({
        changes: [regressed, content],
        rules: [
          {
            id: '70000000-0000-4000-8000-000000000005',
            site_id: null,
            kind: 'fix_regressed',
            enabled: true,
            threshold_points: null,
            channels: ['email'],
          },
          { ...data().rules[1]! },
        ],
        fixEvents: [
          { fix_id: FIX, kind: 'marked_done', at: '2026-11-10T15:00:00.000Z', check_id: null },
          { fix_id: FIX, kind: 'reopened', at: '2026-11-13T10:58:00.000Z', check_id: CHECK },
        ],
      }),
    });
    expect(await deliverAlert(h.deps, CHECK, 'email')).toEqual({ status: 'sent', reason: null });
    const text = h.sent[0]!.text;
    expect(text).toContain(
      'Sent for your alert rules: “A fix you marked done regresses”, “Any change at all, including content”.',
    );
    // The account's zone is UTC here; 2026-11-10 is a Tuesday.
    expect(text).toContain('Marked done Tue 10 Nov; found again at this check.');
    expect(text.match(/Marked done/g)).toHaveLength(1);
  });

  it('sends the alert for a verified fix that broke, saying it was marked done and verified (note 055)', async () => {
    const FIX = 'f0000000-0000-4000-8000-000000000001';
    const regressed: StoredChange = {
      ...content,
      id: '90000000-0000-4000-8000-000000000003',
      kind: 'opened',
      subject: 'content',
      summary: 'No author or date on pages under /articles/',
      where: '/articles/*',
      fix_id: FIX,
    };
    const h = harness({
      data: data({
        changes: [regressed],
        rules: [
          {
            id: '70000000-0000-4000-8000-000000000005',
            site_id: null,
            kind: 'fix_regressed',
            enabled: true,
            threshold_points: null,
            channels: ['email'],
          },
        ],
        // Production's d4e03e40 on fixme.lab: marked done, verified the same minute, reopened 5 days on.
        fixEvents: [
          { fix_id: FIX, kind: 'marked_done', at: '2026-11-10T15:00:00.000Z', check_id: null },
          {
            fix_id: FIX,
            kind: 'verified',
            at: '2026-11-10T15:00:30.000Z',
            check_id: 'c0000000-0000-4000-8000-0000000000ff',
          },
          { fix_id: FIX, kind: 'reopened', at: '2026-11-15T10:58:00.000Z', check_id: CHECK },
        ],
      }),
    });
    expect(await deliverAlert(h.deps, CHECK, 'email')).toEqual({ status: 'sent', reason: null });
    const text = h.sent[0]!.text;
    expect(text).toContain('Sent for your alert rule: “A fix you marked done regresses”.');
    expect(text).toContain(
      'Marked done Tue 10 Nov and verified Tue 10 Nov; found again at this check.',
    );
  });

  it('names only the rules that fired for email, each with its threshold (F-254)', async () => {
    const drop: StoredChange = {
      ...block,
      id: '90000000-0000-4000-8000-000000000004',
      subject: 'text_without_js',
      summary: 'Product pages ship no text without JavaScript',
      where: '/products/*',
      ua: null,
    };
    const h = harness({
      data: data({
        changes: [block, drop],
        rules: [
          // Fires on the GPTBot row, for Slack only: the email does not name it.
          { ...data().rules[0]!, channels: ['slack'] },
          {
            id: '70000000-0000-4000-8000-000000000002',
            site_id: null,
            kind: 'text_drop',
            enabled: true,
            threshold_points: 10,
            channels: ['email'],
          },
        ],
        textShare: { before: 0.8, now: 0.5 },
      }),
    });
    expect(await deliverAlert(h.deps, CHECK, 'email')).toEqual({ status: 'sent', reason: null });
    expect(h.sent[0]!.text).toContain(
      'Sent for your alert rule: “Text without JavaScript drops more than 10 points”.',
    );
    expect(h.sent[0]!.text).not.toContain('A crawler becomes blocked');
  });

  it('asks for the seats whose client scope covers this site (review r1, security S1)', async () => {
    const h = harness();
    await deliverAlert(h.deps, CHECK, 'email');
    expect(h.reads).toContain(`recipients:${ACCOUNT}:${SITE}`);
  });

  it('records the email channel once, with each email rule and its changes', async () => {
    const h = harness();
    await deliverAlert(h.deps, CHECK, 'email');
    expect(h.records).toEqual([
      {
        check_id: CHECK,
        site_id: SITE,
        channel: 'email',
        status: 'sent',
        reason: null,
        destination_hash: emailDestinationHash(PEPPER, [...ADDRESSES].reverse()),
        // The first seat's message, in the order the seats were sent to (Q1, journey step 8).
        provider_message_id: 'p1',
        slack_channel: null,
        sent_at: NOW.toISOString(),
        rules: [
          {
            rule_id: RULE_BLOCK,
            change_ids: [block.id],
            confirmation: 'not_needed',
            confirmed_at: null,
          },
          {
            rule_id: RULE_ANY,
            change_ids: [block.id, content.id],
            confirmation: 'not_needed',
            confirmed_at: null,
          },
        ],
      },
    ]);
    expect(h.captures).toEqual([
      { accountId: ACCOUNT, properties: { channel: 'email', changes: 2 } },
    ]);
  });

  it('a step run again after it completed (a replayed event) sends nobody twice', async () => {
    const h = harness();
    await deliverAlert(h.deps, CHECK, 'email');
    await deliverAlert(h.deps, CHECK, 'email');
    expect(h.sent).toHaveLength(2);
    expect(h.records.map((r) => r.status)).toEqual(['sent', 'sent']);
    // The replay sent nothing, and still records the message the first run sent.
    expect(h.records.map((r) => r.provider_message_id)).toEqual(['p1', 'p1']);
    // Counted on each run that completes with the mail delivered (spec 28, known gaps).
    expect(h.captures).toHaveLength(2);
  });

  it('records the message id of the first seat it reached when an earlier seat’s send failed', async () => {
    let n = 0;
    const h = harness({
      transport: {
        send: async () =>
          ++n === 1
            ? { ok: false, code: 'provider_422', retryable: false }
            : { ok: true, providerId: 'p2' },
      },
    });
    await deliverAlert(h.deps, CHECK, 'email');
    expect(h.records.map((r) => [r.status, r.provider_message_id])).toEqual([['sent', 'p2']]);
  });

  it('records no message id for a channel that was not sent', async () => {
    const h = harness({
      transport: { send: async () => ({ ok: false, code: 'provider_422', retryable: false }) },
    });
    await deliverAlert(h.deps, CHECK, 'email');
    expect(h.records.map((r) => [r.status, r.provider_message_id])).toEqual([['failed', null]]);
  });

  it('lets a retryable failure retry the step', async () => {
    const h = harness({
      transport: { send: async () => ({ ok: false, code: 'provider_503', retryable: true }) },
    });
    await expect(deliverAlert(h.deps, CHECK, 'email')).rejects.toBeInstanceOf(MailRetry);
  });

  it('records a failure that is not retried, with its reason', async () => {
    const h = harness({
      transport: { send: async () => ({ ok: false, code: 'provider_422', retryable: false }) },
    });
    expect(await deliverAlert(h.deps, CHECK, 'email')).toEqual({
      status: 'failed',
      reason: 'send_failed',
    });
    expect(h.captures).toEqual([]);
  });

  it('sends nothing without EMAIL_LINK_SECRET, logs the miss and records it (Q6)', async () => {
    const h = harness({ linkSecret: null });
    expect(await deliverAlert(h.deps, CHECK, 'email')).toEqual({
      status: 'suppressed',
      reason: 'no_link_secret',
    });
    expect(h.sent).toEqual([]);
    expect(h.logs).toEqual([{ event: 'alert.no_link_secret', fields: { check: CHECK } }]);
    expect(h.records[0]!.destination_hash).toBe(NO_DESTINATION);
  });

  it('records no recipients as suppressed', async () => {
    const h = harness({ recipients: [] });
    expect(await deliverAlert(h.deps, CHECK, 'email')).toEqual({
      status: 'suppressed',
      reason: 'no_recipients',
    });
  });

  it('puts no address in a record, a log line or an event', async () => {
    const h = harness({
      transport: { send: async () => ({ ok: false, code: 'provider_422', retryable: false }) },
    });
    await deliverAlert(h.deps, CHECK, 'email');
    for (const a of ADDRESSES) expect(leaked(h)).not.toContain(a);
  });
});

describe('Slack (D5)', () => {
  it('posts one plain-text message per check and records it with the site’s channel', async () => {
    const h = harness();
    expect(await deliverAlert(h.deps, CHECK, 'slack')).toEqual({ status: 'sent', reason: null });
    expect(h.posts).toHaveLength(1);
    expect(h.posts[0]!.text).toContain('Crawlmouse: 1 change on shop.example');
    expect(h.records).toEqual([
      expect.objectContaining({
        channel: 'slack',
        status: 'sent',
        slack_channel: '#seo',
        destination_hash: slackDestinationHash(PEPPER, HOOK),
        rules: [
          {
            rule_id: RULE_BLOCK,
            change_ids: [block.id],
            confirmation: 'not_needed',
            confirmed_at: null,
          },
        ],
      }),
    ]);
    expect(h.captures).toEqual([
      { accountId: ACCOUNT, properties: { channel: 'slack', changes: 1 } },
    ]);
    await deliverAlert(h.deps, CHECK, 'slack');
    expect(h.posts).toHaveLength(1);
  });

  it('sends nothing when the account’s tier has no Slack now, and records why', async () => {
    const h = harness({ slackUrl: null });
    expect(await deliverAlert(h.deps, CHECK, 'slack')).toEqual({
      status: 'suppressed',
      reason: 'slack_unavailable',
    });
    expect(h.posts).toEqual([]);
  });

  it('retries a retryable failure with an error that does not carry the URL', async () => {
    const h = harness({ slack: { ok: false, code: 'slack_503', retryable: true } });
    const err = await deliverAlert(h.deps, CHECK, 'slack').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SlackRetry);
    expect(String((err as Error).message) + String((err as Error).stack)).not.toContain(
      'hooks.slack.com',
    );
    expect(h.slackRows.get(`alert:${CHECK}:slack`)).toBe('failed');
  });

  it('records a retryable failure as failed with its code before the step is retried (note 027)', async () => {
    const h = harness({ slack: { ok: false, code: 'slack_503', retryable: true } });
    await expect(deliverAlert(h.deps, CHECK, 'slack')).rejects.toBeInstanceOf(SlackRetry);
    expect(h.records.map((r) => [r.channel, r.status, r.reason])).toEqual([
      ['slack', 'failed', 'slack_503'],
    ]);
  });

  it('records a refused URL or a 404 as failed, and logs only the code', async () => {
    const h = harness({ slack: { ok: false, code: 'slack_404', retryable: false } });
    expect(await deliverAlert(h.deps, CHECK, 'slack')).toEqual({
      status: 'failed',
      reason: 'slack_404',
    });
    expect(h.logs).toEqual([
      { event: 'alert.slack_failed', fields: { check: CHECK, code: 'slack_404' } },
    ]);
  });

  it('never puts the webhook URL in a record, the Slack ledger, a log line, an event or an answer', async () => {
    for (const slack of [
      { ok: true } as const,
      { ok: false, code: 'slack_404', retryable: false } as const,
      { ok: false, code: 'slack_503', retryable: true } as const,
    ]) {
      const h = harness({ slack });
      const answer = await deliverAlert(h.deps, CHECK, 'slack').catch((e: unknown) => [
        String(e),
        (e as Error).stack,
      ]);
      // anti-vacuity: the ledger was given its key and, on a failure, its code
      expect(h.ledgerCalls.map((c) => c[0])).toEqual(['claimSlack', 'finishSlack']);
      const plan = await planAlert(h.deps, CHECK);
      const out = leaked(h, [answer, plan]);
      expect(out).not.toContain('hooks.slack.com');
      expect(out).not.toContain('topSecretTokenXYZ');
    }
  });
});

describe('a failure stops neither the other seats nor the record (review r1 B2, N4)', () => {
  /** A transport that refuses one address retryably and sends the rest. */
  const failing = (address: string, sent: OutgoingMail[]): MailTransport => ({
    async send(m) {
      if (m.to === address) return { ok: false, code: 'provider_503', retryable: true };
      sent.push(m);
      return { ok: true, providerId: `p${sent.length}` };
    },
  });

  it('sends to the next seat when one seat’s send is retried, records the channel, then retries', async () => {
    const out: OutgoingMail[] = [];
    const h = harness({ transport: failing(ADDRESSES[0]!, out) });
    await expect(deliverAlert(h.deps, CHECK, 'email')).rejects.toBeInstanceOf(MailRetry);
    expect(out.map((m) => m.to)).toEqual([ADDRESSES[1]]);
    expect(h.records.map((r) => [r.status, r.reason])).toEqual([['sent', null]]);
    expect(h.captures).toEqual([]);
  });

  it('records a channel whose every seat is still being retried as failed, retrying', async () => {
    const h = harness({
      transport: { send: async () => ({ ok: false, code: 'provider_503', retryable: true }) },
    });
    await expect(deliverAlert(h.deps, CHECK, 'email')).rejects.toBeInstanceOf(MailRetry);
    expect(h.records.map((r) => [r.status, r.reason])).toEqual([['failed', 'send_retrying']]);
  });

  it('gives every seat its three attempts within the step’s runs, whatever the number of seats', async () => {
    const seats = Array.from({ length: 4 }, (_, k) => ({
      seatId: `e0000000-0000-4000-8000-00000000001${k}`,
      email: `seat${k}@agency.example`,
    }));
    let calls = 0;
    const h = harness({
      recipients: seats,
      transport: {
        send: async () => {
          calls++;
          return { ok: false, code: 'provider_503', retryable: true };
        },
      },
    });
    let answer: unknown = null;
    for (let run = 0; run <= ALERT_RETRIES && answer === null; run++) {
      answer = await deliverAlert(h.deps, CHECK, 'email').catch(() => null);
    }
    expect(answer).toEqual({ status: 'failed', reason: 'send_exhausted' });
    expect(calls).toBe(seats.length * 3);
    for (const s of seats)
      expect(h.ledger.attempts.get(`alert:${CHECK}:email:${s.seatId}`)).toBe(3);
    expect(h.records.at(-1)).toMatchObject({ status: 'failed', reason: 'send_exhausted' });
  });

  it('a send whose record failed counts on the retry that finds it done', async () => {
    const h = harness({ recordFailures: 1 });
    await expect(deliverAlert(h.deps, CHECK, 'email')).rejects.toThrow(/record_alert_delivery/);
    expect(await deliverAlert(h.deps, CHECK, 'email')).toEqual({ status: 'sent', reason: null });
    expect(h.sent).toHaveLength(2);
    expect(h.captures).toEqual([
      { accountId: ACCOUNT, properties: { channel: 'email', changes: 2 } },
    ]);
  });

  it('a Slack post whose record failed counts on the retry that finds it done, and posts once', async () => {
    const h = harness({ recordFailures: 1 });
    await expect(deliverAlert(h.deps, CHECK, 'slack')).rejects.toThrow(/record_alert_delivery/);
    expect(await deliverAlert(h.deps, CHECK, 'slack')).toEqual({ status: 'sent', reason: null });
    expect(h.posts).toHaveLength(1);
    expect(h.captures).toEqual([
      { accountId: ACCOUNT, properties: { channel: 'slack', changes: 1 } },
    ]);
  });
});

describe('what the incident engine tells is left out (issue #703)', () => {
  const engineOn = (h: ReturnType<typeof harness>, ...ids: string[]): AlertDeps => ({
    ...h.deps,
    engineHas: async () => new Set(ids),
  });
  const HELD = { status: 'suppressed', reason: 'engine_on' };

  it('sends nothing on a channel whose every change is the engine’s, and records why', async () => {
    const h = harness();
    const deps = engineOn(h, block.id, content.id);
    for (const channel of ['email', 'slack'] as const) {
      expect(await deliverAlert(deps, CHECK, channel)).toEqual(HELD);
      // The step again answers and records the same.
      expect(await deliverAlert(deps, CHECK, channel)).toEqual(HELD);
    }
    expect([h.sent, h.posts, h.captures, h.ledgerCalls]).toEqual([[], [], [], []]);
    const rule = { confirmation: 'not_needed', confirmed_at: null };
    expect(h.records.map((r) => [r.channel, r.status, r.reason, r.rules])).toEqual([
      ...Array(2).fill([
        'email',
        'suppressed',
        'engine_on',
        [
          { rule_id: RULE_BLOCK, change_ids: [block.id], ...rule },
          { rule_id: RULE_ANY, change_ids: [block.id, content.id], ...rule },
        ],
      ]),
      ...Array(2).fill([
        'slack',
        'suppressed',
        'engine_on',
        [{ rule_id: RULE_BLOCK, change_ids: [block.id], ...rule }],
      ]),
    ]);
    expect(h.records[0]!.destination_hash).toBe(NO_DESTINATION);
  });

  it('sends the rest of a message without them, and records each rule as it went', async () => {
    const h = harness();
    const deps = engineOn(h, block.id);
    expect(await deliverAlert(deps, CHECK, 'email')).toEqual({ status: 'sent', reason: null });
    expect(h.sent).toHaveLength(2);
    expect(h.sent[0]!.text).toContain(content.summary);
    expect(h.sent[0]!.text).not.toContain('GPTBot');
    expect(h.records.map((r) => [r.status, r.reason, r.rules.map((x) => x.change_ids)])).toEqual([
      ['suppressed', 'engine_on', [[block.id]]],
      ['sent', null, [[content.id]]],
    ]);
  });

  it('is asked for the check, and only when a rule fired on the channel', async () => {
    const asked: unknown[] = [];
    const engineHas = async (c: { accountId: string; siteId: string; checkId: string }) => {
      asked.push([c.accountId, c.siteId, c.checkId]);
      return new Set<string>();
    };
    const h = harness();
    await deliverAlert({ ...h.deps, engineHas }, CHECK, 'email');
    expect(asked).toEqual([[ACCOUNT, SITE, CHECK]]);
    const quiet = harness({ data: data({ changes: [] }) });
    await deliverAlert({ ...quiet.deps, engineHas }, CHECK, 'email');
    expect(asked).toHaveLength(1);
  });

  it('sends as without it when the engine has none of the changes', async () => {
    const [plain, none] = [harness(), harness()];
    for (const channel of ['email', 'slack'] as const) {
      await deliverAlert(plain.deps, CHECK, channel);
      await deliverAlert(engineOn(none), CHECK, channel);
    }
    expect(none.sent).toEqual(plain.sent);
    expect(none.posts).toEqual(plain.posts);
    expect(none.records).toEqual(plain.records);
  });

  it('sends nothing when the engine cannot be asked, so the step is tried again', async () => {
    const h = harness();
    const engineHas = async () => Promise.reject(new Error('incident store: 57P01'));
    await expect(deliverAlert({ ...h.deps, engineHas }, CHECK, 'email')).rejects.toThrow(/57P01/);
    expect([h.sent, h.records]).toEqual([[], []]);
  });
});

describe('owner rule R4: what the second read changes in a delivery', () => {
  const AT = '2026-12-05T15:10:42.000Z';
  const agree = {
    first: { [block.id]: 'agree' as const },
    firstAt: AT,
    second: null,
    secondAt: null,
  };
  const disagree = {
    first: { [block.id]: 'disagree' as const },
    firstAt: AT,
    second: null,
    secondAt: null,
  };
  const twiceUnread = {
    first: { [block.id]: 'unread' as const },
    firstAt: null,
    second: { [block.id]: 'unread' as const },
    secondAt: null,
  };

  it('holds a rule whose only change a second read disagreed with: no Slack post, a suppressed row', async () => {
    const h = harness();
    expect(await deliverAlert(h.deps, CHECK, 'slack', disagree)).toEqual({
      status: 'suppressed',
      reason: 'unconfirmed',
    });
    expect(h.posts).toEqual([]);
    expect(h.records).toEqual([
      expect.objectContaining({
        channel: 'slack',
        status: 'suppressed',
        reason: 'unconfirmed',
        rules: [
          {
            rule_id: RULE_BLOCK,
            change_ids: [block.id],
            confirmation: 'unconfirmed_held',
            confirmed_at: null,
          },
        ],
      }),
    ]);
  });

  it('sends the rest of a message without the held change, and records each rule as it went', async () => {
    const h = harness();
    expect(await deliverAlert(h.deps, CHECK, 'email', disagree)).toEqual({
      status: 'sent',
      reason: null,
    });
    expect(h.records.map((r) => [r.status, r.reason, r.rules])).toEqual([
      [
        'suppressed',
        'unconfirmed',
        [
          {
            rule_id: RULE_BLOCK,
            change_ids: [block.id],
            confirmation: 'unconfirmed_held',
            confirmed_at: null,
          },
        ],
      ],
      [
        'sent',
        null,
        [
          {
            rule_id: RULE_ANY,
            change_ids: [content.id],
            confirmation: 'not_needed',
            confirmed_at: null,
          },
        ],
      ],
    ]);
    expect(h.sent.length).toBeGreaterThan(0);
    for (const m of h.sent) {
      expect(m.text).not.toContain(block.summary);
      expect(m.text).toContain(content.summary);
      // Nothing shown waited for a second read, so the message says nothing about one.
      expect(m.text).not.toMatch(/second look/);
    }
  });

  it('says a confirmed change was confirmed, and when, in UTC, after the first line', async () => {
    const h = harness();
    await deliverAlert(h.deps, CHECK, 'email', agree);
    await deliverAlert(h.deps, CHECK, 'slack', agree);
    for (const m of h.sent) {
      expect(m.text).toContain('Confirmed by a second look at 15:10 UTC.');
      expect(m.html).toContain('Confirmed by a second look at 15:10 UTC.');
    }
    const lines = h.posts[0]!.text.split('\n');
    expect(lines[0]).toMatch(/^Crawlmouse: /);
    expect(lines[1]).toBe('Confirmed by a second look at 15:10 UTC.');
  });

  it('sends a change no read could answer for, marked seen once', async () => {
    const h = harness();
    expect(await deliverAlert(h.deps, CHECK, 'slack', twiceUnread)).toEqual({
      status: 'sent',
      reason: null,
    });
    expect(h.posts[0]!.text.split('\n')[1]).toBe(
      'Seen once: a second look could not be taken, so this is not confirmed.',
    );
  });

  it('without reads, sends as before, with no line about a second look', async () => {
    const h = harness();
    await deliverAlert(h.deps, CHECK, 'slack');
    expect(h.posts[0]!.text).not.toMatch(/second look/);
  });
});

describe('owner rule R4, increment 2: each rule is recorded with its standing', () => {
  const AT = '2026-12-05T15:10:42.000Z';
  const standing = (h: ReturnType<typeof harness>) =>
    h.records.flatMap((r) => r.rules.map((x) => [x.rule_id, x.confirmation, x.confirmed_at]));

  it('a confirmed rule carries the time of the read that confirmed it', async () => {
    const h = harness();
    await deliverAlert(h.deps, CHECK, 'slack', {
      first: { [block.id]: 'agree' },
      firstAt: AT,
      second: null,
      secondAt: null,
    });
    expect(standing(h)).toEqual([[RULE_BLOCK, 'confirmed', AT]]);
  });

  it('a rule sent with a change no read answered for is unconfirmed_sent', async () => {
    const h = harness();
    await deliverAlert(h.deps, CHECK, 'slack', {
      first: { [block.id]: 'unread' },
      firstAt: null,
      second: { [block.id]: 'unread' },
      secondAt: null,
    });
    expect(standing(h)).toEqual([[RULE_BLOCK, 'unconfirmed_sent', null]]);
  });

  it('every rule holding a confirmed change is confirmed, and every rule with no reads is not_needed', async () => {
    const h = harness();
    await deliverAlert(h.deps, CHECK, 'email', {
      first: { [block.id]: 'agree' },
      firstAt: AT,
      second: null,
      secondAt: null,
    });
    expect(standing(h)).toEqual([
      [RULE_BLOCK, 'confirmed', AT],
      [RULE_ANY, 'confirmed', AT],
    ]);
    const none = harness();
    await deliverAlert(none.deps, CHECK, 'email');
    expect(standing(none)).toEqual([
      [RULE_BLOCK, 'not_needed', null],
      [RULE_ANY, 'not_needed', null],
    ]);
  });
});

describe('a recovery notice (issue #537)', () => {
  const EARLIER = '90000000-0000-4000-8000-0000000000e1';
  const back: StoredChange = {
    ...block,
    id: '90000000-0000-4000-8000-0000000000b1',
    kind: 'resolved',
    severity: 'info',
    summary: 'GPTBot: disallowed by robots.txt → allowed',
  };
  const recovering = (changes: StoredChange[] = [back]) => {
    const h = harness({
      data: data({
        changes,
        rules: [data().rules[0]!],
        verdicts: { now: { GPTBot: 'allowed' }, before: { GPTBot: 'disallowed_by_robots' } },
      }),
    });
    const on: AlertDeps = {
      ...h.deps,
      earlier: async () => ({
        rows: [
          {
            id: EARLIER,
            kind: 'opened',
            subject: 'crawler_access',
            ua: 'GPTBot',
            fix_id: null,
            detected_at: '2026-11-06T11:00:00.000Z',
          },
        ],
        sent: [{ rule_id: RULE_BLOCK, change_ids: [EARLIER] }],
      }),
    };
    return { h, on };
  };

  it('emails each seat that the problem it was alerted to is resolved, once', async () => {
    const { h, on } = recovering();
    expect(await deliverAlert(on, CHECK, 'email')).toEqual({ status: 'sent', reason: null });
    await deliverAlert(on, CHECK, 'email');
    expect(h.sent.map((m) => m.to)).toEqual(ADDRESSES);
    const m = h.sent[0]!;
    expect(m.subject).toBe('shop.example: 1 problem resolved');
    expect(m.text).toContain('found 1 problem resolved that an earlier alert told you about.');
    expect(m.text).toContain('Resolved: GPTBot: disallowed by robots.txt → allowed');
    expect(m.headers['List-Unsubscribe']).toBeDefined();
    expect(h.records[0]!.rules).toMatchObject([{ rule_id: RULE_BLOCK, change_ids: [back.id] }]);
  });

  it('posts it to Slack as resolved', async () => {
    const { h, on } = recovering();
    await deliverAlert(on, CHECK, 'slack');
    expect(h.posts[0]!.text).toContain('Crawlmouse: 1 problem resolved on shop.example');
  });

  it('waits for the second read, and is held when that read disagrees', async () => {
    const { h, on } = recovering();
    expect(await planAlert(on, CHECK)).toEqual({
      fired: 1,
      channels: ['email', 'slack'],
      confirm: [back.id],
    });
    const reads = {
      first: { [back.id]: 'disagree' as const },
      firstAt: '2026-11-13T11:10:00.000Z',
      second: null,
      secondAt: null,
    };
    expect(await deliverAlert(on, CHECK, 'email', reads)).toEqual({
      status: 'suppressed',
      reason: 'unconfirmed',
    });
    expect(h.sent).toEqual([]);
  });

  it('keeps the alert’s own words when the check also found a problem', async () => {
    const claude: StoredChange = {
      ...block,
      ua: 'ClaudeBot',
      summary: 'ClaudeBot: allowed → disallowed by robots.txt',
    };
    const { h, on } = recovering([back, claude]);
    on.store.data = async () =>
      data({
        changes: [back, claude],
        rules: [data().rules[0]!],
        verdicts: { now: { GPTBot: 'allowed', ClaudeBot: 'disallowed_by_robots' }, before: {} },
      });
    await deliverAlert(on, CHECK, 'email');
    expect(h.sent[0]!.subject).toBe('shop.example: 2 changes, 1 problem');
    expect(h.sent[0]!.text).toContain('Resolved: GPTBot');
  });

  it('sends nothing with recovery notices off', async () => {
    const { h } = recovering();
    expect(await planAlert(h.deps, CHECK)).toEqual({ skip: 'nothing_fired' });
    await deliverAlert(h.deps, CHECK, 'email');
    expect(h.sent).toEqual([]);
  });
});

describe('owner rule R4, increment 2: Q1’s gate on #285 (note 048)', () => {
  const AT = '2026-12-05T15:10:42.000Z';
  const second: StoredChange = {
    ...block,
    id: '90000000-0000-4000-8000-000000000003',
    ua: 'ClaudeBot',
    summary: 'ClaudeBot: allowed → disallowed by robots.txt',
  };

  it('a rule holding one confirmed change and one seen once is unconfirmed_sent, not confirmed', async () => {
    const h = harness({ data: data({ changes: [block, second, content] }) });
    await deliverAlert(h.deps, CHECK, 'email', {
      first: { [block.id]: 'agree', [second.id]: 'unread' },
      firstAt: AT,
      second: { [second.id]: 'unread' },
      secondAt: null,
    });
    const standing = Object.fromEntries(
      h.records.flatMap((r) => r.rules.map((x) => [x.rule_id, [x.confirmation, x.confirmed_at]])),
    );
    // any_change holds both crawler changes: one confirmed, one seen once, so it was not confirmed.
    expect(standing[RULE_ANY]).toEqual(['unconfirmed_sent', null]);
    // crawler_blocked fires on GPTBot's change alone (the verdicts name GPTBot only), which agreed.
    expect(standing[RULE_BLOCK]).toEqual(['confirmed', AT]);
  });

  it('holds no rule that has no change, whatever was dropped', () => {
    const empty = { ruleId: RULE_ANY, changeIds: [] as string[] };
    const one = { ruleId: RULE_BLOCK, changeIds: [block.id] };
    expect(heldRules([empty, one], new Set([block.id]))).toEqual([one]);
    expect(heldRules([empty], new Set())).toEqual([]);
  });
});
