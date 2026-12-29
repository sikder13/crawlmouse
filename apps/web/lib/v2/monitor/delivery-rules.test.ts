import { describe, expect, it } from 'vitest';
import { DeliverySchema, type Delivery } from '../record/read-deliveries';
import {
  bounced,
  deliveryRow,
  LEVEL_DELIVERY,
  nextDigestAt,
  planDigest,
  planOpened,
  planRecovered,
  planTest,
  type Destination,
} from './delivery-rules';
import {
  accept,
  LEVELS,
  onConfirmed,
  onSighting,
  recover,
  type Cause,
  type Incident,
} from './incidents';

const SITE = 'b0000000-0000-4000-8000-000000000001';
const ID = 'd0000000-0000-4000-8000-000000000001';
const OTHER_ID = 'd0000000-0000-4000-8000-000000000002';
/** 03:20 on a Sunday in New York: the middle of the night, on a weekend. */
const NIGHT = '2026-12-27T08:20:00.000Z';
const LATER = '2026-12-27T11:20:00.000Z';

const email: Destination = { channel: 'email', destination: 'hash-owner' };
const second: Destination = { channel: 'email', destination: 'hash-dev' };
const slack: Destination = { channel: 'slack', destination: 'hash-slack' };

const cause = (level: Cause['level'] = 'urgent'): Cause => ({
  site_id: SITE,
  cause_key: 'OAI-SearchBot:firewall',
  level,
});
const opening = onConfirmed([], cause(), NIGHT, ID);
const incident = (opening as { incident: Incident }).incident;
const over = recover(incident, LATER);

/** The rows of the opened messages, one per destination, with the outcome given for each. */
const told = (...to: [Destination, 'sent' | 'failed'][]): Delivery[] =>
  to.map(([d, status]) =>
    deliveryRow(
      planOpened(opening, [d], NIGHT)[0]!,
      status === 'sent' ? { status } : { status, reason: 'http_500' },
      NIGHT,
    ),
  );

const whom = (plans: readonly Destination[]) => plans.map((p) => p.destination);

describe('urgent', () => {
  it('goes at once to every channel set for the site, at night and on a weekend, as `opened`', () => {
    const plans = planOpened(opening, [email, slack], NIGHT);
    expect(plans).toEqual(
      [email, slack].map((d) => ({
        ...d,
        site_id: SITE,
        incident_id: ID,
        kind: 'opened',
        send_at: NIGHT,
      })),
    );
  });

  it('goes to a destination given twice once', () => {
    expect(whom(planOpened(opening, [email, slack, { ...email }], NIGHT))).toEqual([
      'hash-owner',
      'hash-slack',
    ]);
  });

  it('sends nothing while the incident stays open, waits for its confirm read, or was accepted', () => {
    const still = onSighting([incident], cause(), LATER, OTHER_ID);
    expect(still.step).toBe('still_open');
    expect(planOpened(still, [email, slack], LATER)).toEqual([]);
    expect(planOpened(onSighting([], cause(), NIGHT, ID), [email], NIGHT)).toEqual([]);
    const intended = onSighting([accept(incident, LATER)], cause(), LATER, OTHER_ID);
    expect(planOpened(intended, [email], LATER)).toEqual([]);
  });
});

describe('worth knowing', () => {
  it('waits for the weekly digest, as `digest` with no incident', () => {
    const answer = onSighting([], cause('worth_knowing'), NIGHT, ID);
    expect(answer.step).toBe('open');
    expect(planOpened(answer, [email], NIGHT)).toEqual([]);
    expect(planDigest(['worth_knowing'], [email, email], NIGHT, 'America/New_York')).toEqual([
      {
        ...email,
        site_id: null,
        incident_id: null,
        kind: 'digest',
        // Friday 1 January 2027, 09:00 EST.
        send_at: '2027-01-01T14:00:00.000Z',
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
    expect(planOpened(answer, [email, slack], NIGHT)).toEqual([]);
    expect(planDigest(['for_the_record'], [email], NIGHT, 'UTC')).toEqual([]);
    expect(planDigest([], [email], NIGHT, 'UTC')).toEqual([]);
  });
});

describe('each level', () => {
  it('has one way of being told', () => {
    expect(Object.keys(LEVEL_DELIVERY)).toEqual([...LEVELS]);
    expect(LEVELS.map((l) => LEVEL_DELIVERY[l])).toEqual(['at_once', 'weekly_digest', 'not_sent']);
  });
});

describe('recovered', () => {
  it('goes at once to each destination with a `sent` row for the incident, as `recovered`', () => {
    const rows = told([email, 'sent'], [second, 'failed'], [slack, 'sent']);
    expect(planRecovered(over, rows, LATER)).toEqual(
      [email, slack].map((d) => ({
        ...d,
        site_id: SITE,
        incident_id: ID,
        kind: 'recovered',
        send_at: LATER,
      })),
    );
  });

  it('goes to nobody when nobody was told', () => {
    expect(planRecovered(over, [], LATER)).toEqual([]);
    expect(planRecovered(over, told([email, 'failed']), LATER)).toEqual([]);
  });

  it('leaves out an email that bounced', () => {
    const [a, b] = told([email, 'sent'], [second, 'sent']);
    expect(whom(planRecovered(over, [bounced(a!), b!], LATER))).toEqual(['hash-dev']);
  });

  it('does not read another incident’s rows, a digest or a test as being told', () => {
    const [row] = told([email, 'sent']);
    const others: Delivery[] = [
      { ...row!, incident_id: OTHER_ID },
      { ...row!, incident_id: null, kind: 'digest' },
      { ...row!, incident_id: null, kind: 'test' },
    ];
    expect(planRecovered(over, others, LATER)).toEqual([]);
  });

  it('is sent once: a destination already sent its recovery is left out', () => {
    const rows = told([email, 'sent'], [slack, 'sent']);
    const [first] = planRecovered(over, rows, LATER);
    const done = deliveryRow(first!, { status: 'sent' }, LATER);
    expect(whom(planRecovered(over, [...rows, done], LATER))).toEqual(['hash-slack']);
  });

  it('is not sent for an incident still open, or closed as intended', () => {
    const rows = told([email, 'sent']);
    expect(planRecovered(incident, rows, LATER)).toEqual([]);
    expect(planRecovered(accept(incident, LATER), rows, LATER)).toEqual([]);
  });
});

describe('the rows', () => {
  const sent = { status: 'sent' } as const;

  it('of each kind are rows the reader accepts', () => {
    const plans = [
      ...planOpened(opening, [email], NIGHT),
      ...planRecovered(over, told([email, 'sent']), LATER),
      ...planDigest(['worth_knowing'], [email], NIGHT, 'UTC'),
      planTest(SITE, slack, NIGHT),
    ];
    const rows = plans.map((p) => DeliverySchema.parse(deliveryRow(p, sent, LATER)));
    expect(rows.map((r) => [r.kind, r.incident_id])).toEqual([
      ['opened', ID],
      ['recovered', ID],
      ['digest', null],
      ['test', null],
    ]);
  });

  it('of a test alert name the site and no incident', () => {
    expect(planTest(SITE, slack, NIGHT)).toEqual({
      ...slack,
      site_id: SITE,
      incident_id: null,
      kind: 'test',
      send_at: NIGHT,
    });
  });

  it('of a bounced email are `failed` with the reason `bounced`; Slack does not bounce', () => {
    const [mail] = told([email, 'sent']);
    expect(DeliverySchema.parse(bounced(mail!))).toEqual({
      ...mail,
      status: 'failed',
      reason: 'bounced',
    });
    expect(() => bounced(told([slack, 'sent'])[0]!)).toThrow(RangeError);
  });
});
