/**
 * S-10: the Fix page's Free developer-ticket count uses the service role, so it must run only for
 * a kept Free check whose reader `readableCheck` has already proven a member of the keeping
 * account. An unkept or paid check opens no service-role client.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { findCheck, fixesAsOf, fixture } from '../../../../lib/v2/fixtures';
import { isFreeFix } from '../../../../lib/v2/view/free-fixes';
import { CHECKS } from '../../../../lib/v2/recordings';
import type { ReadyCheck } from './page-data';

vi.mock('server-only', () => ({}));
const admin = vi.fn(() => ({ tag: 'service-role client' }));
vi.mock('../../../../lib/supabase/admin', () => ({ supabaseAdmin: admin }));
const ticketsSent = vi.fn(async () => 2);
vi.mock('../../../../lib/v2/account/fixes-store', () => ({
  supabaseFixesStore: () => ({ ticketsSent }),
}));

const { freeTicketsUsed, fixOf } = await import('./ReadyPage');

const SITE = '11111111-1111-4111-8111-111111111111';
const ACCOUNT = '22222222-2222-4222-8222-222222222222';
const CHECK = '33333333-3333-4333-8333-333333333333';

function minimalRead(
  kept: boolean,
  plan: 'free' | 'pro',
  accountId: string | null = ACCOUNT,
): ReadyCheck {
  return {
    state: 'ready',
    kept,
    plan,
    competitors: 0,
    host: 'example.com',
    checkId: CHECK,
    map: null,
    dataset: {
      checks: [{ id: CHECK, site_id: SITE }],
      sites: [{ id: SITE, account_id: accountId }],
    },
  } as unknown as ReadyCheck;
}

describe('freeTicketsUsed: service-role read for Free ticket cap', () => {
  beforeEach(() => {
    admin.mockClear();
    ticketsSent.mockClear();
  });

  it('an unkept check opens no service-role client', async () => {
    expect(await freeTicketsUsed(minimalRead(false, 'free'))).toBeNull();
    expect(admin).not.toHaveBeenCalled();
    expect(ticketsSent).not.toHaveBeenCalled();
  });

  it('a paid check opens no service-role client', async () => {
    expect(await freeTicketsUsed(minimalRead(true, 'pro'))).toBeNull();
    expect(admin).not.toHaveBeenCalled();
    expect(ticketsSent).not.toHaveBeenCalled();
  });

  it('a kept Free check reads ticketsSent for the keeping account', async () => {
    expect(await freeTicketsUsed(minimalRead(true, 'free'))).toBe(2);
    expect(admin).toHaveBeenCalledTimes(1);
    expect(ticketsSent).toHaveBeenCalledWith(ACCOUNT);
  });

  it('a read that throws returns null and never fails the page', async () => {
    ticketsSent.mockRejectedValueOnce(new Error('down'));
    expect(await freeTicketsUsed(minimalRead(true, 'free'))).toBeNull();
  });
});

describe('fixOf: S-10 TicketCard wiring by plan and kept status', () => {
  const ds = structuredClone(fixture('bad-site'));
  const checkId = CHECKS.badFirstAudit;
  const check = findCheck(ds, checkId);
  const seen = fixesAsOf(ds, check);
  const openFix = seen.find((f) => isFreeFix(ds, check, f))!;
  const lockedFix = seen.find((f) => !isFreeFix(ds, check, f))!;

  function readyFor(plan: 'free' | 'pro', kept: boolean): ReadyCheck {
    const copy = structuredClone(ds);
    for (const s of copy.sites) {
      s.account_id = kept ? ACCOUNT : null;
    }
    return {
      state: 'ready',
      checkId,
      host: copy.sites[0]!.host,
      kept,
      plan,
      competitors: 0,
      dataset: copy as unknown as ReadyCheck['dataset'],
      map: null,
    };
  }

  it('on a kept Free open fix with 1 of 3 used: shows send form and remaining counter', () => {
    const found = fixOf(readyFor('free', true), openFix.id, null, 1)!;
    expect(found.view.kind).toBe('open');
    expect(found.ticket).not.toBeNull();
    expect(found.ticket!.send).not.toBeNull();
    expect(found.ticket!.remaining).toBe('2 of 3 tickets left on Free.');
    expect(found.ticket!.event).toEqual({
      finding_type: openFix.type,
      surface: 'result',
      plan: 'free',
    });
    expect(found.ticket!.href).toBeNull();
  });

  it('on a kept Free open fix with 3 of 3 used: hides send form and says all 3 are used', () => {
    const found = fixOf(readyFor('free', true), openFix.id, null, 3)!;
    expect(found.ticket).not.toBeNull();
    expect(found.ticket!.send).toBeNull();
    expect(found.ticket!.remaining).toBe('All 3 tickets on Free are used.');
  });

  it('on a kept Pro open fix: shows send form with no Free counter', () => {
    const found = fixOf(readyFor('pro', true), openFix.id, null, null)!;
    expect(found.ticket).not.toBeNull();
    expect(found.ticket!.send).not.toBeNull();
    expect(found.ticket!.remaining).toBeNull();
    expect(found.ticket!.event.plan).toBe('pro');
  });

  it('on an unkept anonymous open fix: shows TicketCard without email form', () => {
    const found = fixOf(readyFor('free', false), openFix.id, null, null)!;
    expect(found.ticket).not.toBeNull();
    expect(found.ticket!.send).toBeNull();
    expect(found.ticket!.remaining).toBeNull();
  });

  it('on a locked Free fix: mounts no TicketCard', () => {
    const found = fixOf(readyFor('free', true), lockedFix.id, null, 0)!;
    expect(found.view.kind).toBe('locked');
    expect(found.ticket).toBeNull();
  });
});
