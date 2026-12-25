/**
 * `supabaseMintDeps`: which client each dependency uses, and `report_minted` through the real
 * `captureServerEvent`, read at a stubbed fetch, so the consent gate is the one that ships.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { fixture } from '../fixtures';
import { FIRST_AUDIT } from '../view/segment/test-helpers';
import { buildPublicSnapshot } from './build-snapshot';

vi.mock('@/lib/rate-limit', () => ({ checkRateLimit: vi.fn() }));
vi.mock('@/lib/turnstile', () => ({ verifyTurnstileToken: vi.fn() }));
const loaded = vi.hoisted(() => ({ reader: null as unknown }));
vi.mock('@/lib/v2/pipeline/load', async () => {
  const { fixture: f } = await import('../fixtures');
  return {
    supabaseCheckReader: (sb: unknown) => ({ sb }),
    loadCheckWithHistory: async (reader: unknown) => {
      loaded.reader = reader;
      return f('bad-site');
    },
  };
});

const { supabaseMintDeps } = await import('./mint-deps');

const CHECK = FIRST_AUDIT['bad-site'];
let calls: string[];

/** A client that records `<name>.<table>.<method>` and answers `answer`. */
function client(name: string, answer: { data: unknown; error: unknown }) {
  const chain: Record<string, unknown> = {};
  for (const m of ['select', 'eq', 'insert'])
    chain[m] = (...args: unknown[]) => {
      calls.push(
        `${name}.${m}${m === 'insert' ? `:${Object.keys(args[0] as object).join(',')}` : ''}`,
      );
      return m === 'insert' ? Promise.resolve({ error: null }) : chain;
    };
  chain.maybeSingle = async () => answer;
  return {
    auth: { getUser: async () => ({ data: { user: { id: 'u-1' } } }) },
    from: (table: string) => {
      calls.push(`${name}.from:${table}`);
      return chain;
    },
    rpc: async (fn: string, args: unknown) => {
      calls.push(`${name}.rpc:${fn}:${JSON.stringify(args)}`);
      return answer;
    },
  } as unknown as SupabaseClient;
}

const fetchMock = vi.fn(async () => new Response(null, { status: 200 }));

beforeEach(() => {
  calls = [];
  vi.stubEnv('NEXT_PUBLIC_POSTHOG_KEY', 'phc_test');
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockClear();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('supabaseMintDeps', () => {
  it('reads the user, the check and the membership through the caller’s session', async () => {
    const coverage = { stopped: { at_cap: true }, jobs: { crawl: true, crawler_tests: true } };
    const session = client('session', {
      data: { site_id: 'site-1', status: 'partial', coverage },
      error: null,
    });
    const deps = supabaseMintDeps(session, client('admin', { data: null, error: null }), null);
    expect(await deps.user()).toEqual({ id: 'u-1' });
    expect(await deps.checkAsCaller(CHECK)).toEqual({
      siteId: 'site-1',
      status: 'partial',
      coverage,
    });
    await deps.isMemberForSite('site-1');
    expect(calls).toEqual([
      'session.from:checks',
      'session.select',
      'session.eq',
      'session.rpc:is_member_for_site:{"p_site":"site-1"}',
    ]);
  });

  it('a membership answer other than true is not a member', async () => {
    for (const data of [false, null, 'true']) {
      const deps = supabaseMintDeps(
        client('session', { data, error: null }),
        client('admin', { data: null, error: null }),
        null,
      );
      expect(await deps.isMemberForSite('site-1')).toBe(false);
    }
    const failing = supabaseMintDeps(
      client('session', { data: null, error: { message: 'boom' } }),
      client('admin', { data: null, error: null }),
      null,
    );
    await expect(failing.isMemberForSite('site-1')).rejects.toThrow(/is_member_for_site/);
  });

  it('asks seat_may(<the site’s account>, mint_report) through the session, never the service role (Q16)', async () => {
    const asked: string[] = [];
    const session = {
      from: (table: string) => {
        asked.push(`from:${table}`);
        const chain = {
          select: () => chain,
          eq: (c: string, v: string) => (asked.push(`eq:${c}=${v}`), chain),
          maybeSingle: async () => ({ data: { account_id: 'acct-1' }, error: null }),
        };
        return chain;
      },
      rpc: async (fn: string, args: unknown) => {
        asked.push(`rpc:${fn}:${JSON.stringify(args)}`);
        return { data: true, error: null };
      },
    } as unknown as SupabaseClient;
    const admin = client('admin', { data: null, error: null });
    expect(await supabaseMintDeps(session, admin, null).mayMint('site-1')).toBe(true);
    expect(asked).toEqual([
      'from:sites',
      'eq:id=site-1',
      'rpc:seat_may:{"p_account":"acct-1","p_action":"mint_report"}',
    ]);
    expect(calls).toEqual([]);
  });

  it('a seat_may answer other than true may not mint; a site with no account may not either (Q16)', async () => {
    for (const data of [false, null, 'true']) {
      const s = client('session', { data, error: null });
      expect(await supabaseMintDeps(s, s, null).mayMint('site-1')).toBe(false);
    }
  });

  it('reads the existing report, the dataset and writes the row with the service role', async () => {
    const admin = client('admin', { data: { slug: 'first' }, error: null });
    const deps = supabaseMintDeps(client('session', { data: null, error: null }), admin, null);
    expect(await deps.slugForCheck(CHECK)).toBe('first');
    const at = '2026-11-12T18:00:00.000Z';
    const { snapshot, accountId } = await deps.snapshotOf(CHECK, at);
    expect(loaded.reader).toEqual({ sb: admin });
    expect(snapshot).toEqual(buildPublicSnapshot(fixture('bad-site'), CHECK, at));
    expect(accountId).toBe(fixture('bad-site').sites[0]!.account_id);
    await deps.insert({
      slug: 's',
      audit_id: null,
      check_id: CHECK,
      site_id: 'site-1',
      account_id: 'a',
      domain: 'example-outfitter.com',
      report_snapshot: snapshot,
      minted_by: 'u-1',
    });
    expect(calls).toEqual([
      'admin.from:public_reports',
      'admin.select',
      'admin.eq',
      'admin.from:public_reports',
      'admin.insert:slug,audit_id,check_id,site_id,account_id,domain,report_snapshot,minted_by',
    ]);
  });

  it('sends report_minted {kind: v2} keyed by the person who minted, with the account, when the visitor’s consent allows', async () => {
    const quiet = client('x', { data: null, error: null });
    await supabaseMintDeps(quiet, quiet, 'cm_consent=granted').reportMinted('acct-1', 'u-1');
    // S-13: a new public link is also one `report_shared`, sent after `report_minted`.
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const bodies = fetchMock.mock.calls.map(
      (c) => JSON.parse(String((c as unknown as [string, RequestInit])[1].body)) as object,
    );
    expect(bodies[0]).toMatchObject({
      event: 'report_minted',
      distinct_id: 'u-1',
      properties: { kind: 'v2', account_id: 'acct-1' },
    });
    expect(bodies[1]).toMatchObject({
      event: 'report_shared',
      distinct_id: 'u-1',
      properties: { kind: 'public_link', format: 'html', account_id: 'acct-1' },
    });
  });

  it('sends nothing when the visitor declined', async () => {
    const quiet = client('x', { data: null, error: null });
    await supabaseMintDeps(quiet, quiet, 'cm_consent=denied').reportMinted('acct-1', 'u-1');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('hostTakenDown', () => {
  /** A service role that holds one site row and records what `public_reports` is asked. */
  function admin(site: { host: string } | null, taken: boolean) {
    const asked: unknown[][] = [];
    const from = (table: string) => {
      const q: Record<string, unknown> = {};
      q.select = () => q;
      q.eq = (...args: unknown[]) => {
        if (table === 'public_reports') asked.push(args);
        return q;
      };
      q.not = () => q;
      q.maybeSingle = async () => ({ data: site, error: null });
      q.limit = async () => ({ data: taken ? [{ slug: 'down' }] : [], error: null });
      return q;
    };
    return { client: { from } as unknown as SupabaseClient, asked };
  }

  it('asks by the normalized domain, as public_reports stores it', async () => {
    const { client, asked } = admin({ host: 'www.Taken.Example.' }, true);
    const deps = supabaseMintDeps({} as SupabaseClient, client, null);
    expect(await deps.hostTakenDown('site-1')).toBe(true);
    expect(asked).toEqual([['domain', 'taken.example']]);
  });

  it('a site it cannot read throws, so the mint does not go through', async () => {
    const { client } = admin(null, false);
    const deps = supabaseMintDeps({} as SupabaseClient, client, null);
    await expect(deps.hostTakenDown('site-1')).rejects.toThrow('takedown');
  });
});

describe('the cap', () => {
  it("counts the caller's bucket at v1's per-user cap and window", async () => {
    const { checkRateLimit } = await import('@/lib/rate-limit');
    const { MINT_REPORTS_PER_DAY } = await import('@/lib/limits');
    vi.mocked(checkRateLimit).mockResolvedValue({ allowed: true } as never);
    const deps = supabaseMintDeps(
      client('session', { data: null, error: null }),
      client('admin', { data: null, error: null }),
      null,
    );
    await deps.rateLimit('mint:u-1');
    expect(checkRateLimit).toHaveBeenCalledWith(
      'mint:u-1',
      MINT_REPORTS_PER_DAY,
      24 * 60 * 60 * 1000,
    );
  });
});
