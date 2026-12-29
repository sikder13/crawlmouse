import { describe, expect, it } from 'vitest';
import {
  DeliverySchema,
  NewDeliverySchema,
  readDeliveries,
  type Delivery,
} from './read-deliveries';

const SITE = 'b0000000-0000-4000-8000-000000000001';
const OTHER_SITE = 'b0000000-0000-4000-8000-000000000002';
const ACCOUNT = 'a0000000-0000-4000-8000-000000000001';
const INCIDENT = 'd0000000-0000-4000-8000-000000000001';
const OTHER_INCIDENT = 'd0000000-0000-4000-8000-000000000002';
const AT = '2026-12-29T21:05:12Z';

const row = (o: Partial<Delivery> = {}): Delivery => ({
  id: 'e0000000-0000-4000-8000-000000000001',
  incident_id: INCIDENT,
  site_id: SITE,
  account_id: ACCOUNT,
  idempotency_key: 'opened:1',
  message_kind: 'opened',
  level: 'urgent',
  channel: 'email',
  destination_hash: '0123456789abcdef'.repeat(4),
  destination_label: 'o…@example.com',
  status: 'sent',
  reason: null,
  attempts: 1,
  http_status: 200,
  provider_message_id: 'msg_1',
  error_code: null,
  next_retry_at: null,
  created_at: AT,
  sent_at: AT,
  updated_at: AT,
  ...o,
});
const source = (rows: readonly unknown[]) => ({ rows: async () => rows });

const pending = { status: 'pending', sent_at: null, attempts: 0 } as const;
const failed = { status: 'failed', sent_at: null, reason: 'http_500' } as const;
const suppressed = {
  status: 'suppressed',
  sent_at: null,
  reason: 'unsubscribed',
  attempts: 0,
} as const;

describe('readDeliveries, over fixture rows', () => {
  it('answers who was told, oldest first by the instant each row was created', async () => {
    // Its other times are the earliest, so an order by either would put it first.
    const recovered = row({
      message_kind: 'recovered',
      created_at: '2026-12-30T01:00:00Z',
      sent_at: '2026-12-01T00:00:00Z',
      updated_at: '2026-12-01T00:00:00Z',
    });
    // The same second with and without a fraction: as text, `.500Z` sorts before `Z`.
    const late = row({ channel: 'slack', created_at: '2026-12-29T21:05:12.500Z' });
    const got = await readDeliveries(source([recovered, late, row()]), { siteId: SITE });
    expect(got).toEqual([row(), late, recovered]);
  });

  it('passes the query on, and answers no other site’s or incident’s rows', async () => {
    const asked: unknown[] = [];
    const test = row({ message_kind: 'test', incident_id: null });
    const rows = [row(), test, row({ incident_id: OTHER_INCIDENT }), row({ site_id: OTHER_SITE })];
    const port = {
      rows: async (q: unknown) => {
        asked.push(q);
        return rows;
      },
    };
    const query = { siteId: SITE, incidentId: INCIDENT };
    expect(await readDeliveries(port, query)).toEqual([row()]);
    expect(asked).toEqual([query]);
    expect(await readDeliveries(port, { siteId: SITE })).toHaveLength(3);
  });

  it('throws on a row of another shape rather than leaving it out', async () => {
    await expect(readDeliveries(source([row(), { id: 1 }]), { siteId: SITE })).rejects.toThrow();
  });
});

describe('a delivery row', () => {
  it('has the columns of public.incident_deliveries, and its id once it is stored', () => {
    const { id, ...unsaved } = row();
    expect(Object.keys(DeliverySchema.shape).sort()).toEqual(
      [
        'id',
        'incident_id',
        'site_id',
        'account_id',
        'idempotency_key',
        'message_kind',
        'level',
        'channel',
        'destination_hash',
        'destination_label',
        'status',
        'reason',
        'attempts',
        'http_status',
        'provider_message_id',
        'error_code',
        'next_retry_at',
        'created_at',
        'sent_at',
        'updated_at',
      ].sort(),
    );
    expect(DeliverySchema.safeParse(unsaved).success).toBe(false);
    expect(NewDeliverySchema.safeParse(unsaved).success).toBe(true);
    expect(NewDeliverySchema.safeParse({ ...unsaved, id }).success).toBe(false);
  });

  it.each<[string, Partial<Record<keyof Delivery, unknown>>, boolean]>([
    // incident_id is null for a digest and a test, and for no other kind.
    ['opened with its incident', {}, true],
    ['opened without one', { incident_id: null }, false],
    ['escalated with its incident', { message_kind: 'escalated' }, true],
    ['escalated without one', { message_kind: 'escalated', incident_id: null }, false],
    ['recovered with its incident', { message_kind: 'recovered' }, true],
    ['recovered without one', { message_kind: 'recovered', incident_id: null }, false],
    ['a reminder with its incident', { message_kind: 'reminder' }, true],
    ['a reminder without one', { message_kind: 'reminder', incident_id: null }, false],
    ['a digest with no incident', { message_kind: 'digest', incident_id: null }, true],
    ['a digest naming an incident', { message_kind: 'digest' }, false],
    ['a test with no incident', { message_kind: 'test', incident_id: null }, true],
    ['a test naming an incident', { message_kind: 'test' }, false],
    ['a kind that is not one', { message_kind: 'warning' }, false],
    // The site and the account are always named.
    ['a digest with no site', { message_kind: 'digest', incident_id: null, site_id: null }, false],
    ['a test with no site', { message_kind: 'test', incident_id: null, site_id: null }, false],
    ['no account', { account_id: null }, false],
    // The enums.
    ['worth knowing', { level: 'worth_knowing' }, true],
    ['for the record', { level: 'for_the_record' }, true],
    ['no level', { level: null }, false],
    ['a level that is not one', { level: 'critical' }, false],
    ['by Slack', { channel: 'slack' }, true],
    ['by webhook', { channel: 'webhook' }, true],
    ['a channel that is not one', { channel: 'sms' }, false],
    // The destination is a hash and a label.
    ['an address for a hash', { destination_hash: 'owner@example.com' }, false],
    ['a hash in upper case', { destination_hash: 'A'.repeat(64) }, false],
    ['a short hash', { destination_hash: 'a'.repeat(63) }, false],
    ['a long hash', { destination_hash: 'a'.repeat(65) }, false],
    ['no label', { destination_label: null }, true],
    ['an empty label', { destination_label: '' }, false],
    ['the longest label', { destination_label: 'a'.repeat(120) }, true],
    ['a longer label', { destination_label: 'a'.repeat(121) }, false],
    ['an empty key', { idempotency_key: '' }, false],
    ['the longest key', { idempotency_key: 'k'.repeat(200) }, true],
    ['a longer key', { idempotency_key: 'k'.repeat(201) }, false],
    // The reason: with failed and suppressed, and with no other status.
    ['pending', pending, true],
    ['pending with a reason', { ...pending, reason: 'bounced' }, false],
    ['sent with a reason', { reason: 'bounced' }, false],
    ['a bounce', { ...failed, reason: 'bounced' }, true],
    ['failed with no reason', { ...failed, reason: null }, false],
    ['suppressed', suppressed, true],
    ['suppressed with no reason', { ...suppressed, reason: null }, false],
    ['a reason in words', { ...failed, reason: 'It bounced' }, false],
    ['a status that is not one', { status: 'queued' }, false],
    // sent_at: with sent, and with no other status.
    ['sent with no time', { sent_at: null }, false],
    ['pending with a sent time', { ...pending, sent_at: AT }, false],
    ['failed with a sent time', { ...failed, sent_at: AT }, false],
    ['suppressed with a sent time', { ...suppressed, sent_at: AT }, false],
    // Tries.
    ['five tries', { attempts: 5 }, true],
    ['six tries', { attempts: 6 }, false],
    ['fewer than no tries', { attempts: -1 }, false],
    ['half a try', { attempts: 1.5 }, false],
    ['failed, to be tried again', { ...failed, next_retry_at: AT }, true],
    ['suppressed after a try', { ...suppressed, attempts: 1 }, false],
    ['suppressed, to be tried again', { ...suppressed, next_retry_at: AT }, false],
    // What the provider answered.
    ['HTTP 100', { http_status: 100 }, true],
    ['HTTP 599', { http_status: 599 }, true],
    ['HTTP 99', { http_status: 99 }, false],
    ['HTTP 600', { http_status: 600 }, false],
    ['nothing from the provider', { http_status: null, provider_message_id: null }, true],
    ['the longest message id', { provider_message_id: 'm'.repeat(200) }, true],
    ['a longer message id', { provider_message_id: 'm'.repeat(201) }, false],
    ['an error code', { ...failed, error_code: 'timeout' }, true],
    ['an error code in words', { ...failed, error_code: 'Timed out' }, false],
    ['no created time', { created_at: null }, false],
    ['no updated time', { updated_at: null }, false],
    ['a column the table does not have', { destination: 'x' } as object, false],
  ])('%s', (_, o, ok) => {
    expect(DeliverySchema.safeParse({ ...row(), ...o }).success).toBe(ok);
  });
});
