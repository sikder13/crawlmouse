/**
 * Issue #647: the Today board's reads. How many are sent does not depend on how many clients there are,
 * each names the sites it is for, and nothing is read for a site that is not the account's.
 * What row security lets each seat read is proved on the migrated database, in app/board-screens.test.tsx.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Site } from '@crawlmouse/types/v2';
import { describe, expect, it } from 'vitest';
import { fixture } from '../fixtures';
import { MANUAL_LOOKS_PER_DAY } from './manual-look';
import { readTodayClients, SCHEDULED_LOOKS } from './today-store';

type Call = [method: string, ...args: unknown[]];

/** A client that counts its requests and answers each table with `answers`. */
function counting(answers: Record<string, unknown[]> = {}, error: { code: string } | null = null) {
  const requests: { table: string; calls: Call[] }[] = [];
  const client = {
    from(table: string) {
      const request = { table, calls: [] as Call[] };
      requests.push(request);
      const chain: object = new Proxy(
        {},
        {
          get: (_t, method: string) =>
            method === 'then'
              ? (resolve: (v: unknown) => void) =>
                  resolve({ data: error ? null : (answers[table] ?? []), error })
              : (...args: unknown[]) => (request.calls.push([method, ...args]), chain),
        },
      );
      return chain;
    },
  } as unknown as SupabaseClient;
  return { client, requests };
}

const ACCOUNT = '00000000-0000-4000-8000-0000000000aa';
const base = fixture('bad-site').sites[0]!;
const sites = (n: number): Site[] =>
  Array.from({ length: n }, (_, i) => ({
    ...base,
    id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
    account_id: ACCOUNT,
    host: `client-${i}.example`,
    staging_of_site_id: null,
    paused: false,
  }));
const options = {
  userId: null,
  now: new Date('2026-12-30T12:00:00.000Z'),
  looksRun: true,
  incidents: true,
  incidentPages: false,
  manualLooks: false,
};
const read = (client: SupabaseClient, list: Site[]) =>
  readTodayClients(client, { sites: list, checks: [], changes: [] }, ACCOUNT, options);

describe('the Today board’s reads', () => {
  it('sends the same four requests for one client and for fifty', async () => {
    for (const n of [1, 50]) {
      const { client, requests } = counting();
      expect(await read(client, sites(n))).toHaveLength(n);
      expect(requests.map((r) => r.table)).toEqual([
        'sites',
        'incidents',
        'incidents',
        'client_alert_routes',
      ]);
      const ids = sites(n).map((s) => s.id);
      expect(requests[0]!.calls).toContainEqual(['in', 'id', ids]);
      for (const r of requests.slice(1, 3)) expect(r.calls).toContainEqual(['in', 'site_id', ids]);
      expect(requests[3]!.calls).toContainEqual(['eq', 'account_id', ACCOUNT]);
    }
  });

  it('reads no incident while they are off', async () => {
    const { client, requests } = counting();
    const d = { sites: sites(3), checks: [], changes: [] };
    await readTodayClients(client, d, ACCOUNT, { ...options, incidents: false });
    expect(requests.map((r) => r.table)).toEqual(['sites', 'client_alert_routes']);
  });

  it('names every column it reads: `looks.body` is granted to no caller', async () => {
    const { client, requests } = counting();
    await read(client, sites(1));
    const selects = requests.map((r) => r.calls.find(([m]) => m === 'select')![1] as string);
    for (const s of selects) expect(s).not.toMatch(/\*|\bbody\b/);
    expect(requests[0]!.calls).toContainEqual([
      'in',
      'looks.kind',
      ['hourly_robots_day', 'daily_look', 'manual_look'],
    ]);
  });

  it('reads as many looks of a site as three days store, so manual ones hide no scheduled one', async () => {
    const { client, requests } = counting();
    await read(client, sites(1));
    expect(requests[0]!.calls).toContainEqual([
      'limit',
      3 * (SCHEDULED_LOOKS.length + MANUAL_LOOKS_PER_DAY),
      { referencedTable: 'looks' },
    ]);
  });

  it('reads nothing with no client', async () => {
    const { client, requests } = counting();
    expect(await read(client, [])).toEqual([]);
    expect(requests).toEqual([]);
  });

  it('leaves out a staging copy and another account’s site', async () => {
    const [one, copy, other] = sites(3) as [Site, Site, Site];
    const { client, requests } = counting();
    const rows = await read(client, [
      one,
      { ...copy, staging_of_site_id: one.id },
      { ...other, account_id: '00000000-0000-4000-8000-0000000000bb' },
    ]);
    expect(rows.map((r) => r.host)).toEqual([one.host]);
    expect(requests[0]!.calls).toContainEqual(['in', 'id', [one.id]]);
  });

  it('shows no row of a site it did not ask for, whatever is answered', async () => {
    const [one, other] = sites(2) as [Site, Site];
    const { client } = counting({
      incidents: [
        {
          id: 'i',
          site_id: other.id,
          opened_at: '2026-12-30T10:00:00+00:00',
          closed_at: null,
          level: 'urgent',
          five_part: null,
          incident_deliveries: [],
        },
      ],
    });
    expect(await read(client, [one])).toMatchObject([{ host: one.host, open: null }]);
  });

  it('a read that fails stops the page rather than reading as unchanged', async () => {
    const { client } = counting({}, { code: '42501' });
    await expect(read(client, sites(1))).rejects.toThrow(/today board: reading .*: 42501/);
  });
});
