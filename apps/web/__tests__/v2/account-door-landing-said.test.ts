/**
 * What the first-login hook reports for the Continue page to say (lane e2, screens 27-29), against
 * every applied migration in PGlite: the trial's end as the account row holds it, the account's zone,
 * and the named site's fate, with the first check said to have started only when it was requested.
 */
import type { PGlite } from '@electric-sql/pglite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TRIAL_DAYS } from '../../lib/billing/state-machine';
import type { FirstAudit } from '../../lib/auth/door-store';
import { hashLedgerValue, ledgerValues } from '../../lib/auth/ledger';
import { runFirstLogin, type FirstLoginDeps } from '../../lib/auth/first-login';
import {
  accountOf,
  doorDb,
  pgliteDoorStore,
  pgliteEntitlementStore,
  signUp,
} from './_lib/door-pglite';

const PEPPER = 'k'.repeat(40);
const NOW = new Date('2026-11-05T12:00:00.000Z');
const FIRST = {
  emailConfirmedAt: '2026-11-05T11:59:58.000Z',
  lastSignInAt: '2026-11-05T11:59:58.120Z',
};
const LATER = { emailConfirmedAt: '2026-08-01T10:00:00Z', lastSignInAt: '2026-11-05T11:59:59Z' };

let db: PGlite;
beforeEach(async () => {
  db = await doorDb();
}, 60_000);
afterEach(async () => {
  await db?.close();
});

function deps(firstAudit?: FirstAudit): FirstLoginDeps {
  return {
    store: pgliteDoorStore(db),
    entitlement: pgliteEntitlementStore(db),
    admit: async () => true,
    report: vi.fn(),
    pepper: PEPPER,
    now: () => NOW,
    dispatch: async () => {},
    firstAudit,
  };
}

async function input(
  email: string,
  over: { signup?: { site?: string; tz?: string }; later?: boolean } = {},
) {
  const userId = await signUp(db, email);
  return {
    userId,
    email,
    ...(over.later ? LATER : FIRST),
    device: `dev-${email}`,
    ip: '203.0.113.7',
    signup: over.signup ?? null,
  };
}

describe('the trial, as the Continue page says it', () => {
  it('a started trial reports the end the account row holds, and the zone to say it in', async () => {
    const i = await input('new@example.com', { signup: { tz: 'Asia/Kolkata' } });
    const r = await runFirstLogin(deps(), i);
    expect(r.trial).toBe('started');
    const row = await accountOf(db, i.userId);
    expect(r.trialEndsAt).toBe(row.trial_ends_at!.toISOString());
    // Independently: the no-card trial runs TRIAL_DAYS from the sign-in.
    expect(r.trialEndsAt).toBe(new Date(NOW.getTime() + TRIAL_DAYS * 86_400_000).toISOString());
    expect(r.zone).toBe('Asia/Kolkata');
  });

  it('a trial the ledger refused reports no end', async () => {
    const i = await input('again@example.com');
    const other = await signUp(db, 'prior@example.org');
    const { id } = await accountOf(db, other);
    for (const v of ledgerValues({ email: i.email, device: i.device, ip: i.ip })) {
      await db.query(
        `insert into public.trial_ledger (kind, value_hash, account_id, trial_kind, created_at)
         values ($1, $2, $3, 'pro', now() - interval '10 days')`,
        [v.kind, hashLedgerValue(PEPPER, v.kind, v.value), id],
      );
    }
    const r = await runFirstLogin(deps(), i);
    expect(r.trial).toBe('denied');
    expect(r.trialEndsAt).toBeUndefined();
  });

  it('a later sign-in reports no trial end and no site', async () => {
    const r = await runFirstLogin(deps(), await input('back@example.com', { later: true }));
    expect(r.trial).toBe('not_first');
    expect(r.trialEndsAt).toBeUndefined();
    expect(r.site).toBeUndefined();
  });
});

describe('the named site, as the Continue page says it', () => {
  it('attached, with the first check requested: the host, and the request’s answer', async () => {
    const firstAudit = vi.fn<FirstAudit>(async () => 'requested');
    const r = await runFirstLogin(
      deps(firstAudit),
      await input('named@example.com', { signup: { site: 'Named.example' } }),
    );
    expect(r.site).toEqual({ host: 'named.example', added: true, firstCheck: 'requested' });
  });

  it.each(['has_check', 'paused', 'capacity', 'domain_limit'] as const)(
    'attached, the first check answered %s: that answer, never "requested"',
    async (answer) => {
      const r = await runFirstLogin(
        deps(async () => answer),
        await input(`a-${answer}@example.com`, { signup: { site: 'a.example' } }),
      );
      expect(r.site).toEqual({ host: 'a.example', added: true, firstCheck: answer });
    },
  );

  it('attached, the request threw or there is no requester: no answer', async () => {
    const threw = await runFirstLogin(
      deps(async () => {
        throw new Error('down');
      }),
      await input('threw@example.com', { signup: { site: 'b.example' } }),
    );
    expect(threw.site).toEqual({ host: 'b.example', added: true, firstCheck: null });
    const none = await runFirstLogin(
      deps(),
      await input('none@example.com', { signup: { site: 'c.example' } }),
    );
    expect(none.site).toEqual({ host: 'c.example', added: true, firstCheck: null });
  });

  it('no room: the host, the plan’s limit and its tier, and nothing attached', async () => {
    const i = await input('full@example.com', {
      later: true,
      signup: { site: 'Second.example.com' },
    });
    const a = await accountOf(db, i.userId);
    await db.query(`insert into public.sites (account_id, host) values ($1, 'first.example.com')`, [
      a.id,
    ]);
    const r = await runFirstLogin(deps(), i);
    expect(r.siteFull).toBe(true);
    expect(r.site).toEqual({ host: 'second.example.com', added: false, limit: 1, tier: 'free' });
  });

  it('a name that is not a site reports no site', async () => {
    const r = await runFirstLogin(
      deps(),
      await input('forged@example.com', { signup: { site: '10.0.0.1' } }),
    );
    expect(r.site).toBeUndefined();
  });
});
