import { beforeEach, describe, expect, it } from 'vitest';
import { fixture } from '../fixtures';
import { FIRST_AUDIT } from '../view/segment/test-helpers';
import { buildPublicSnapshot } from './build-snapshot';
import { mintV2, type MintV2Deps, type WriteError } from './mint';

const CHECK = FIRST_AUDIT['bad-site'];
const SITE = 'site-1';
const ACCOUNT = 'acct-1';
const NOW = new Date('2026-11-12T18:00:00.000Z');
const snapshot = buildPublicSnapshot(fixture('bad-site'), CHECK, NOW.toISOString());

/** Each dependency call, in order, by name: the order is what the guards are about. */
let calls: string[];
let state: {
  user: { id: string } | null;
  check: Awaited<ReturnType<MintV2Deps['checkAsCaller']>>;
  member: boolean;
  mayMint: boolean;
  capAllowed: boolean;
  turnstileOk: boolean;
  existing: (string | null)[];
  insertErrors: (WriteError | null)[];
  accountId: string | null;
  takenDown: boolean;
};
let slugs: string[];
let inserted: Record<string, unknown>[];
let verified: [string, string | undefined][];
let limits: [string][];

function deps(): MintV2Deps {
  const log =
    <A extends unknown[], R>(name: string, fn: (...a: A) => R) =>
    (...a: A): R => {
      calls.push(name);
      return fn(...a);
    };
  return {
    user: log('user', async () => state.user),
    checkAsCaller: log('checkAsCaller', async () => state.check),
    isMemberForSite: log('isMemberForSite', async () => state.member),
    mayMint: log('mayMint', async () => state.mayMint),
    rateLimit: log('rateLimit', async (key: string) => {
      limits.push([key]);
      return { allowed: state.capAllowed };
    }),
    verifyTurnstile: log('verifyTurnstile', async (token: string, ip?: string) => {
      verified.push([token, ip]);
      return state.turnstileOk;
    }),
    hostTakenDown: log('hostTakenDown', async () => state.takenDown),
    slugForCheck: log('slugForCheck', async () => state.existing.shift() ?? null),
    snapshotOf: log('snapshotOf', async () => ({ snapshot, accountId: state.accountId })),
    insert: log('insert', async (row: Record<string, unknown>) => {
      inserted.push(row);
      return { error: state.insertErrors.shift() ?? null };
    }),
    reportMinted: log('reportMinted', async () => {}),
    newSlug: () => slugs.shift()!,
    now: () => NOW,
  };
}

/** The service-role dependencies: none may run before the caller's membership is known. */
const SERVICE_ROLE = ['hostTakenDown', 'slugForCheck', 'snapshotOf', 'insert'];

const mint = (token?: string, ip = '9.9.9.9') =>
  mintV2(deps(), token ? { checkId: CHECK, turnstileToken: token } : { checkId: CHECK }, ip);

beforeEach(() => {
  calls = [];
  state = {
    user: { id: 'u-1' },
    check: { siteId: SITE, status: 'finished', coverage: null },
    member: true,
    mayMint: true,
    capAllowed: true,
    turnstileOk: true,
    existing: [],
    insertErrors: [],
    accountId: ACCOUNT,
    takenDown: false,
  };
  slugs = ['slug-a', 'slug-b', 'slug-c', 'slug-d'];
  inserted = [];
  verified = [];
  limits = [];
});

describe('mintV2', () => {
  it('mints a finished check of the caller’s site: one row, unlisted and noindex by default', async () => {
    expect(await mint()).toEqual({ status: 200, body: { slug: 'slug-a', alreadyPublic: false } });
    expect(inserted).toEqual([
      {
        slug: 'slug-a',
        audit_id: null,
        check_id: CHECK,
        site_id: SITE,
        account_id: ACCOUNT,
        domain: 'example-outfitter.com',
        report_snapshot: snapshot,
        minted_by: 'u-1',
      },
    ]);
    // The defaults decide visibility: the row names neither column (mint.db.test.ts reads them).
    expect(Object.keys(inserted[0]!)).not.toContain('listed');
    expect(Object.keys(inserted[0]!)).not.toContain('indexable');
    expect(calls.filter((c) => c === 'reportMinted')).toHaveLength(1);
  });

  it('needs a signed-in caller: 401 before anything else', async () => {
    state.user = null;
    expect(await mint()).toEqual({ status: 401, body: { error: 'auth_required' } });
    expect(calls).toEqual(['user']);
  });

  it('another account’s check is a 404, and nothing is read with the service role', async () => {
    state.member = false;
    expect(await mint()).toEqual({ status: 404, body: { error: 'not_found' } });
    expect(calls.filter((c) => SERVICE_ROLE.includes(c))).toEqual([]);
    expect(calls).toContain('isMemberForSite');
  });

  it('a check the caller’s session cannot see is the same 404', async () => {
    state.check = null;
    expect(await mint()).toEqual({ status: 404, body: { error: 'not_found' } });
    expect(calls.filter((c) => SERVICE_ROLE.includes(c))).toEqual([]);
  });

  it('the membership check runs before any service-role read', async () => {
    await mint();
    const member = calls.indexOf('isMemberForSite');
    expect(member).toBeGreaterThan(-1);
    for (const name of SERVICE_ROLE) expect(calls.indexOf(name)).toBeGreaterThan(member);
  });

  it('a seat whose role may not mint is 403 role_refused, asked after membership, and nothing is read with the service role (Q16)', async () => {
    state.mayMint = false;
    expect(await mint()).toEqual({ status: 403, body: { error: 'role_refused' } });
    expect(calls.indexOf('mayMint')).toBeGreaterThan(calls.indexOf('isMemberForSite'));
    expect(calls.filter((c) => SERVICE_ROLE.includes(c))).toEqual([]);
    expect(inserted).toEqual([]);
  });

  it('a non-member is not asked the role: the 404 comes first (Q16)', async () => {
    state.member = false;
    state.mayMint = false;
    expect(await mint()).toEqual({ status: 404, body: { error: 'not_found' } });
    expect(calls).not.toContain('mayMint');
  });

  it('a partial check is 409 check_partial; one not finished is 409 check_not_finished', async () => {
    state.check = { siteId: SITE, status: 'partial', coverage: null };
    expect(await mint()).toEqual({ status: 409, body: { error: 'check_partial' } });
    for (const status of ['queued', 'running', 'failed', 'deferred']) {
      state.check = { siteId: SITE, status, coverage: null };
      expect(await mint()).toEqual({ status: 409, body: { error: 'check_not_finished' } });
    }
    expect(inserted).toEqual([]);
  });

  it('a check partial for its page cap alone mints, as it did while it read as finished (S-511)', async () => {
    const capped = (at_cap: boolean, crawl: boolean, crawler_tests: boolean) => ({
      siteId: SITE,
      status: 'partial',
      coverage: { stopped: { at_cap }, jobs: { crawl, crawler_tests } },
    });
    for (const other of [
      capped(false, true, true),
      capped(true, false, true),
      capped(true, true, false),
    ]) {
      state.check = other;
      expect(await mint()).toEqual({ status: 409, body: { error: 'check_partial' } });
    }
    expect(inserted).toEqual([]);
    state.check = capped(true, true, true);
    expect(await mint()).toEqual({ status: 200, body: { slug: 'slug-a', alreadyPublic: false } });
    expect(inserted).toHaveLength(1);
  });

  it('a check that met its cap with fewer pages fetched mints; one its site refused does not (S-610)', async () => {
    const partial = (stopped: object, crawl: boolean) => ({
      siteId: SITE,
      status: 'partial',
      coverage: {
        pages_discovered: 900,
        stopped: { page_cap: 500, at_cap: false, ...stopped },
        jobs: { crawl, crawler_tests: crawl },
      },
    });
    state.check = partial({ site_stopped: true, refused: true }, false);
    expect(await mint()).toEqual({ status: 409, body: { error: 'check_partial' } });
    expect(inserted).toEqual([]);
    state.check = partial({}, true);
    expect((await mint()).status).toBe(200);
  });

  it('a host with a taken-down report is 409, before any read of a report, and writes nothing', async () => {
    state.takenDown = true;
    const r = await mint();
    expect(r).toEqual({ status: 409, body: { error: 'host_taken_down' } });
    expect(inserted).toEqual([]);
    expect(calls).not.toContain('slugForCheck');
    expect(calls).not.toContain('snapshotOf');
  });

  it('the same for a check of it already minted: its old slug is not answered', async () => {
    state.takenDown = true;
    state.existing = ['the-old-slug'];
    expect((await mint()).body).toEqual({ error: 'host_taken_down' });
  });

  it('a caller who may not mint is not told the host was taken down', async () => {
    state.takenDown = true;
    state.mayMint = false;
    expect((await mint()).status).toBe(403);
    state.mayMint = true;
    state.member = false;
    expect((await mint()).status).toBe(404);
    expect(calls).not.toContain('hostTakenDown');
  });

  it('a check already minted answers its slug, with no second row', async () => {
    state.existing = ['first'];
    expect(await mint()).toEqual({ status: 200, body: { slug: 'first', alreadyPublic: true } });
    expect(inserted).toEqual([]);
    expect(calls).not.toContain('reportMinted');
  });

  it('a double mint answers the same slug both times', async () => {
    const first = await mint();
    state.existing = ['slug-a'];
    const second = await mint();
    expect([first.body, second.body]).toEqual([
      { slug: 'slug-a', alreadyPublic: false },
      { slug: 'slug-a', alreadyPublic: true },
    ]);
    expect(inserted).toHaveLength(1);
  });

  it('a concurrent mint that won the unique check index is answered with its slug', async () => {
    state.existing = [null, 'winner'];
    state.insertErrors = [{ code: '23505', message: 'public_reports_check_uq' }];
    expect(await mint()).toEqual({ status: 200, body: { slug: 'winner', alreadyPublic: true } });
    expect(calls).not.toContain('reportMinted');
  });

  it('a slug collision is retried with a fresh slug', async () => {
    state.insertErrors = [{ code: '23505', message: 'public_reports_pkey' }];
    expect(await mint()).toEqual({ status: 200, body: { slug: 'slug-b', alreadyPublic: false } });
    expect(inserted.map((r) => r.slug)).toEqual(['slug-a', 'slug-b']);
  });

  it('three collisions are refused, and an unknown column is minting_unavailable', async () => {
    const dup = { code: '23505' };
    state.insertErrors = [dup, dup, dup];
    expect((await mint()).status).toBe(500);
    state.insertErrors = [{ code: 'PGRST204', message: "Could not find the 'check_id' column" }];
    expect(await mint()).toEqual({ status: 503, body: { error: 'minting_unavailable' } });
  });

  // Note 083: this answer was a 500 nobody saw. It now throws, so the route reports it to Sentry and
  // answers the same 500 'could not mint'.
  it('any other write error throws, naming its code and message, for the route to report', async () => {
    state.insertErrors = [{ code: '42501', message: 'permission denied' }];
    await expect(mint()).rejects.toThrow('public_reports insert failed: 42501 permission denied');
  });
});

describe('mintV2’s cap and Turnstile: v1’s authed path', () => {
  it('counts the caller’s own bucket at v1’s per-user cap', async () => {
    await mint();
    expect(limits).toEqual([['mint:u-1']]);
  });

  it('cap spent and no token: 429 captcha_required, before the check is read', async () => {
    state.capAllowed = false;
    expect(await mint()).toEqual({ status: 429, body: { error: 'captcha_required' } });
    expect(calls).toEqual(['user', 'rateLimit']);
  });

  it('cap spent and a bad token: 429 captcha_failed; a good one passes', async () => {
    state.capAllowed = false;
    state.turnstileOk = false;
    expect(await mint('spent')).toEqual({ status: 429, body: { error: 'captcha_failed' } });
    state.turnstileOk = true;
    expect((await mint('tok', 'unknown')).status).toBe(200);
    expect(verified).toEqual([
      ['spent', '9.9.9.9'],
      ['tok', undefined],
    ]);
  });

  it('a token is not checked while the cap holds', async () => {
    expect((await mint('tok')).status).toBe(200);
    expect(verified).toEqual([]);
  });
});

describe('mintV2 with a site that has no account', () => {
  it('is a 404 and inserts nothing', async () => {
    state.accountId = null;
    expect(await mint()).toEqual({ status: 404, body: { error: 'not_found' } });
    expect(inserted).toEqual([]);
  });
});
