import { describe, expect, it } from 'vitest';
import { DeliverySchema, readDeliveries, type Delivery } from './read-deliveries';

const SITE = 'b0000000-0000-4000-8000-000000000001';
const OTHER_SITE = 'b0000000-0000-4000-8000-000000000002';
const INCIDENT = 'd0000000-0000-4000-8000-000000000001';
const OTHER_INCIDENT = 'd0000000-0000-4000-8000-000000000002';

const row = (o: Partial<Delivery> = {}): Delivery => ({
  site_id: SITE,
  incident_id: INCIDENT,
  kind: 'opened',
  channel: 'email',
  destination: 'hash-owner',
  status: 'sent',
  reason: null,
  at: '2026-12-29T21:05:12Z',
  ...o,
});
const source = (rows: readonly unknown[]) => ({ rows: async () => rows });

describe('readDeliveries, over fixture rows', () => {
  it('answers who was told, oldest first by instant', async () => {
    const recovered = row({ kind: 'recovered', at: '2026-12-30T01:00:00Z' });
    // The same second with and without a fraction: as text, `.500Z` sorts before `Z`.
    const late = row({ channel: 'slack', at: '2026-12-29T21:05:12.500Z' });
    const got = await readDeliveries(source([recovered, late, row()]), { siteId: SITE });
    expect(got).toEqual([row(), late, recovered]);
  });

  it('passes the query on, and answers no other site’s or incident’s rows', async () => {
    const asked: unknown[] = [];
    const test = row({ kind: 'test', incident_id: null });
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
  it.each<[string, Partial<Delivery>, boolean]>([
    ['opened with its incident', {}, true],
    ['opened without one', { incident_id: null }, false],
    ['recovered without one', { kind: 'recovered', incident_id: null }, false],
    ['a digest with no incident', { kind: 'digest', incident_id: null, site_id: null }, true],
    ['a digest naming an incident', { kind: 'digest' }, false],
    ['a test with no incident', { kind: 'test', incident_id: null }, true],
    ['a test naming an incident', { kind: 'test' }, false],
    ['a bounce', { status: 'failed', reason: 'bounced' }, true],
    ['failed with no reason', { status: 'failed' }, false],
    ['sent with a reason', { reason: 'bounced' }, false],
    ['a kind that is not one', { kind: 'warning' as never }, false],
  ])('%s', (_, o, ok) => {
    expect(DeliverySchema.safeParse(row(o)).success).toBe(ok);
  });
});
