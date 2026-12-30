import { describe, expect, it } from 'vitest';
import { DeliverySchema, type NewDelivery } from '../record/read-deliveries';
import {
  atLeast,
  bounced,
  deliveryRow,
  emailLabel,
  LEVEL_DELIVERY,
  nextDigestAt,
  planDigest,
  planOpened,
  planRecovered,
  planTest,
  slackLabel,
  type Destination,
  type Outcome,
  type PlannedDelivery,
} from './delivery-rules';
import {
  accept,
  LEVELS,
  onConfirmed,
  onSighting,
  recover,
  supersede,
  type Cause,
  type Incident,
} from './incidents';

const SITE = 'b0000000-0000-4000-8000-000000000001';
const ACCOUNT = 'a0000000-0000-4000-8000-000000000001';
const ID = 'd0000000-0000-4000-8000-000000000001';
const OTHER_ID = 'd0000000-0000-4000-8000-000000000002';
/** 03:20 on a Sunday in New York: the middle of the night, on a weekend. */
const NIGHT = '2026-12-27T08:20:00.000Z';
const LATER = '2026-12-27T11:20:00.000Z';

const OWNER = 'a'.repeat(64);
const DEV = 'b'.repeat(64);
const ROOM = 'c'.repeat(64);
const HOOK = 'd'.repeat(64);
const email: Destination = {
  channel: 'email',
  destination_hash: OWNER,
  destination_label: 'o…@example.com',
};
const second: Destination = { channel: 'email', destination_hash: DEV, destination_label: null };
const slack: Destination = {
  channel: 'slack',
  destination_hash: ROOM,
  destination_label: '#alerts',
};
const webhook: Destination = {
  channel: 'webhook',
  destination_hash: HOOK,
  destination_label: 'hooks.example.com',
};
const site = { siteId: SITE, accountId: ACCOUNT };

const cause = (level: Cause['level'] = 'urgent'): Cause => ({
  site_id: SITE,
  cause_key: 'OAI-SearchBot:firewall',
  level,
});
const opening = onConfirmed([], cause(), NIGHT, ID);
const incident = (opening as { incident: Incident }).incident;
const over = recover(incident, LATER);

/** The rows of the opened messages, one per destination, with the outcome given for each. */
const told = (...to: [Destination, NewDelivery['status']][]): NewDelivery[] =>
  to.map(([d, status]) =>
    deliveryRow(
      planOpened(opening, ACCOUNT, [d], NIGHT)[0]!,
      status === 'sent' || status === 'pending' ? { status } : { status, reason: 'http_500' },
      NIGHT,
    ),
  );

const whom = (plans: readonly Destination[]) => plans.map((p) => p.destination_hash);

describe('urgent', () => {
  it('goes at once to every channel set for the site, at night and on a weekend, as `opened`', () => {
    const plans = planOpened(opening, ACCOUNT, [email, slack, webhook], NIGHT);
    expect(plans).toEqual(
      [email, slack, webhook].map((d) => ({
        ...d,
        site_id: SITE,
        account_id: ACCOUNT,
        incident_id: ID,
        message_kind: 'opened',
        level: 'urgent',
        idempotency_key: `opened:${ID}:${d.channel}:${d.destination_hash}`,
        send_at: NIGHT,
      })),
    );
  });

  it('goes once to each channel and hash, whatever its label, under the first label', () => {
    const relabelled = { ...email, destination_label: 'another label' };
    const sameHash: Destination = { ...slack, destination_hash: OWNER };
    const plans = planOpened(opening, ACCOUNT, [email, sameHash, relabelled], NIGHT);
    expect(plans.map((p) => [p.channel, p.destination_hash, p.destination_label])).toEqual([
      ['email', OWNER, email.destination_label],
      ['slack', OWNER, '#alerts'],
    ]);
  });

  it('carries nothing of a destination but its channel, hash and label', () => {
    const raw = { ...email, address: 'owner@example.com' };
    const plans = [
      ...planOpened(opening, ACCOUNT, [raw], NIGHT),
      ...planDigest(['worth_knowing'], site, [raw], NIGHT, 'UTC'),
      planTest(site, raw, NIGHT),
    ];
    expect(plans).toHaveLength(3);
    expect(JSON.stringify(plans)).not.toContain('owner@example.com');
  });

  it('sends nothing while the incident stays open, waits for its confirm read, or was accepted', () => {
    const still = onSighting([incident], cause(), LATER, OTHER_ID);
    expect(still.step).toBe('still_open');
    expect(planOpened(still, ACCOUNT, [email, slack], LATER)).toEqual([]);
    expect(planOpened(onSighting([], cause(), NIGHT, ID), ACCOUNT, [email], NIGHT)).toEqual([]);
    const intended = onSighting([accept(incident, LATER)], cause(), LATER, OTHER_ID);
    expect(planOpened(intended, ACCOUNT, [email], LATER)).toEqual([]);
  });
});

describe('worth knowing', () => {
  it('waits for the weekly digest, as `digest` naming the site and no incident', () => {
    const answer = onSighting([], cause('worth_knowing'), NIGHT, ID);
    expect(answer.step).toBe('open');
    expect(planOpened(answer, ACCOUNT, [email], NIGHT)).toEqual([]);
    // Friday 1 January 2027, 09:00 EST.
    const due = '2027-01-01T14:00:00.000Z';
    expect(planDigest(['worth_knowing'], site, [email, email], NIGHT, 'America/New_York')).toEqual([
      {
        ...email,
        site_id: SITE,
        account_id: ACCOUNT,
        incident_id: null,
        message_kind: 'digest',
        level: 'worth_knowing',
        idempotency_key: `digest:${SITE}:${due}:email:${OWNER}`,
        send_at: due,
      },
    ]);
  });

  // Each instant worked by hand from the zone's offset on that Friday.
  it.each([
    ['before the clocks go back', '2026-10-28T12:00:00Z', 'America/New_York', '2026-10-30T13:00'],
    [
      'across the clocks going back',
      '2026-10-30T13:00:00Z',
      'America/New_York',
      '2026-11-06T14:00',
    ],
    [
      'before the clocks go forward',
      '2027-03-10T12:00:00Z',
      'America/New_York',
      '2027-03-12T14:00',
    ],
    [
      'across the clocks going forward',
      '2027-03-12T14:00:00Z',
      'America/New_York',
      '2027-03-19T13:00',
    ],
    [
      'in Berlin, across its own change',
      '2027-03-26T08:00:00Z',
      'Europe/Berlin',
      '2027-04-02T07:00',
    ],
    [
      'in Tokyo, Friday there at Friday 00:00 UTC',
      '2026-12-30T12:00:00Z',
      'Asia/Tokyo',
      '2027-01-01T00:00',
    ],
    [
      'in Auckland, Friday there on Thursday UTC',
      '2026-12-30T12:00:00Z',
      'Pacific/Auckland',
      '2026-12-31T20:00',
    ],
    [
      'in Kolkata, on a half-hour offset',
      '2026-12-30T12:00:00Z',
      'Asia/Kolkata',
      '2027-01-01T03:30',
    ],
  ])('is due Friday 09:00 on the account’s clock: %s', (_, now, zone, due) => {
    expect(nextDigestAt(now, zone)).toBe(`${due}:00.000Z`);
  });

  it('is due this Friday until 09:00, and next Friday from 09:00', () => {
    const at = (now: string) => nextDigestAt(now, 'UTC');
    expect(at('2027-01-01T08:59:59.999Z')).toBe('2027-01-01T09:00:00.000Z');
    expect(at('2027-01-01T09:00:00.000Z')).toBe('2027-01-08T09:00:00.000Z');
  });
});

describe('for the record', () => {
  it('is not sent, at once or in the digest', () => {
    const answer = onSighting([], cause('for_the_record'), NIGHT, ID);
    expect(planOpened(answer, ACCOUNT, [email, slack], NIGHT)).toEqual([]);
    expect(planDigest(['for_the_record'], site, [email], NIGHT, 'UTC')).toEqual([]);
    expect(planDigest([], site, [email], NIGHT, 'UTC')).toEqual([]);
  });
});

describe('each level', () => {
  it('has one way of being told', () => {
    expect(Object.keys(LEVEL_DELIVERY)).toEqual([...LEVELS]);
    expect(LEVELS.map((l) => LEVEL_DELIVERY[l])).toEqual(['at_once', 'weekly_digest', 'not_sent']);
  });
});

describe('a least level to tell', () => {
  it('takes that level and those above it', () => {
    const told = LEVELS.map((min) => LEVELS.filter((level) => atLeast(level, min)));
    expect(told).toEqual([
      ['urgent'],
      ['urgent', 'worth_knowing'],
      ['urgent', 'worth_knowing', 'for_the_record'],
    ]);
  });
});

describe('a label', () => {
  it('masks an address, and names a Slack channel only by a channel’s name', () => {
    expect(['ann@client.test', 'a@client.test', 'nobody'].map(emailLabel)).toEqual([
      'a…@client.test',
      '…@client.test',
      null,
    ]);
    const names = ['#client-alerts', null, 'https://hooks.slack.com/services/T/B/x', 'ann@x.test'];
    expect(names.map(slackLabel)).toEqual(['#client-alerts', 'Slack', 'Slack', 'Slack']);
  });
});

describe('recovered', () => {
  it('goes at once to each destination with a `sent` row for the incident, as `recovered`', () => {
    const rows = told([email, 'sent'], [second, 'failed'], [slack, 'sent'], [webhook, 'sent']);
    expect(planRecovered(over, ACCOUNT, rows, LATER)).toEqual(
      [email, slack, webhook].map((d) => ({
        ...d,
        site_id: SITE,
        account_id: ACCOUNT,
        incident_id: ID,
        message_kind: 'recovered',
        level: 'urgent',
        idempotency_key: `recovered:${ID}:${d.channel}:${d.destination_hash}`,
        send_at: LATER,
      })),
    );
  });

  it('goes to nobody when nobody was told', () => {
    expect(planRecovered(over, ACCOUNT, [], LATER)).toEqual([]);
    const rows = told([email, 'failed'], [slack, 'pending'], [webhook, 'suppressed']);
    expect(rows.map((r) => r.status)).toEqual(['failed', 'pending', 'suppressed']);
    expect(planRecovered(over, ACCOUNT, rows, LATER)).toEqual([]);
  });

  it('goes to a destination told by an escalation or a reminder', () => {
    const [a, b] = told([email, 'sent'], [slack, 'sent']);
    const rows: NewDelivery[] = [
      { ...a!, message_kind: 'escalated' },
      { ...b!, message_kind: 'reminder' },
    ];
    expect(whom(planRecovered(over, ACCOUNT, rows, LATER))).toEqual([OWNER, ROOM]);
  });

  it('leaves out an email that bounced', () => {
    const [a, b] = told([email, 'sent'], [second, 'sent']);
    expect(whom(planRecovered(over, ACCOUNT, [bounced(a!, LATER), b!], LATER))).toEqual([DEV]);
  });

  it('does not read another incident’s rows, a digest or a test as being told', () => {
    const [row] = told([email, 'sent']);
    const others: NewDelivery[] = [
      { ...row!, incident_id: OTHER_ID },
      { ...row!, incident_id: null, message_kind: 'digest' },
      { ...row!, incident_id: null, message_kind: 'test' },
    ];
    expect(planRecovered(over, ACCOUNT, others, LATER)).toEqual([]);
  });

  it('is sent once: a destination already sent its recovery is left out', () => {
    const rows = told([email, 'sent'], [slack, 'sent']);
    const [first] = planRecovered(over, ACCOUNT, rows, LATER);
    const done = deliveryRow(first!, { status: 'sent' }, LATER);
    expect(whom(planRecovered(over, ACCOUNT, [...rows, done], LATER))).toEqual([ROOM]);
  });

  it('is not sent for an incident still open, closed as intended, or superseded', () => {
    const rows = told([email, 'sent']);
    const replaced = supersede(incident, LATER);
    expect(replaced.close_reason).toBe('superseded');
    for (const i of [incident, accept(incident, LATER), replaced]) {
      expect(planRecovered(i, ACCOUNT, rows, LATER)).toEqual([]);
    }
  });
});

describe('the rows', () => {
  const sent = { status: 'sent' } as const;

  it('of each kind are rows the reader accepts', () => {
    const plans = [
      ...planOpened(opening, ACCOUNT, [email], NIGHT),
      ...planRecovered(over, ACCOUNT, told([email, 'sent']), LATER),
      ...planDigest(['worth_knowing'], site, [email], NIGHT, 'UTC'),
      planTest(site, webhook, NIGHT),
    ];
    const rows = plans.map((p) =>
      DeliverySchema.parse({ id: OTHER_ID, ...deliveryRow(p, sent, LATER) }),
    );
    expect(rows.map((r) => [r.message_kind, r.incident_id, r.site_id, r.level])).toEqual([
      ['opened', ID, SITE, 'urgent'],
      ['recovered', ID, SITE, 'urgent'],
      ['digest', null, SITE, 'worth_knowing'],
      ['test', null, SITE, 'for_the_record'],
    ]);
    expect(new Set(rows.map((r) => r.idempotency_key)).size).toBe(4);
  });

  it('of a test alert name the site and no incident', () => {
    expect(planTest(site, slack, NIGHT)).toEqual({
      ...slack,
      site_id: SITE,
      account_id: ACCOUNT,
      incident_id: null,
      message_kind: 'test',
      level: 'for_the_record',
      idempotency_key: `test:${SITE}:${NIGHT}:slack:${ROOM}`,
      send_at: NIGHT,
    });
  });

  describe('of each outcome', () => {
    const [planned] = planOpened(opening, ACCOUNT, [email], NIGHT);
    const unsent = ({ send_at: _due, ...columns }: PlannedDelivery) => columns;
    const blank = {
      ...unsent(planned!),
      reason: null,
      attempts: 0,
      http_status: null,
      provider_message_id: null,
      error_code: null,
      next_retry_at: null,
      created_at: LATER,
      sent_at: null,
      updated_at: LATER,
    };

    it.each<[string, Outcome, Partial<NewDelivery>]>([
      ['pending, before its first try', { status: 'pending' }, {}],
      ['sent', { status: 'sent' }, { attempts: 1, sent_at: LATER }],
      [
        'sent on the third try, with what the provider answered',
        { status: 'sent', attempts: 3, http_status: 200, provider_message_id: 'msg_1' },
        { sent_at: LATER },
      ],
      ['failed', { status: 'failed', reason: 'http_500' }, { attempts: 1 }],
      [
        'failed, to be tried again',
        {
          status: 'failed',
          reason: 'timeout',
          error_code: 'etimedout',
          next_retry_at: '2026-12-27T11:25:00.000Z',
        },
        { attempts: 1 },
      ],
      ['suppressed, not tried', { status: 'suppressed', reason: 'unsubscribed' }, {}],
    ])('%s', (_, outcome, rest) => {
      expect(deliveryRow(planned!, outcome, LATER)).toEqual({ ...blank, ...outcome, ...rest });
    });

    it('throws on one the table refuses', () => {
      const make = (o: Outcome) => () => deliveryRow(planned!, o, LATER);
      expect(make({ status: 'failed', reason: 'It timed out' })).toThrow();
      expect(make({ status: 'sent', attempts: 6 })).toThrow();
      expect(make({ status: 'sent', reason: 'bounced' } as Outcome)).toThrow();
    });
  });

  it('of a bounced email are `failed`, `bounced` and no longer sent; no other channel bounces', () => {
    const [mail] = told([email, 'sent']);
    expect(mail!.sent_at).toBe(NIGHT);
    const stored = DeliverySchema.parse({ id: OTHER_ID, ...mail });
    const after = bounced(stored, LATER);
    expect(after).toEqual({
      ...stored,
      status: 'failed',
      reason: 'bounced',
      sent_at: null,
      updated_at: LATER,
    });
    expect(DeliverySchema.parse(after)).toEqual(after);
    for (const other of [slack, webhook]) {
      expect(() => bounced(told([other, 'sent'])[0]!, LATER)).toThrow(RangeError);
    }
  });
});
