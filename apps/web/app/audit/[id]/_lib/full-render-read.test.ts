/**
 * Row 17: the Without-JS page's full-render read uses the service role, so it must run only for a
 * kept check, whose reader `readableCheck` has already proven a member of the keeping account
 * (`loadCheckFor`: `kept` is `access.accountId !== null`). An unkept check, read by anyone holding its
 * id, reads nothing with the service role and shows no control.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const admin = vi.fn(() => ({ tag: 'service-role client' }));
vi.mock('../../../../lib/supabase/admin', () => ({ supabaseAdmin: admin }));
const control = vi.fn(async () => ({ kind: 'control' }));
vi.mock('../../../../lib/v2/account/full-render', () => ({ readFullRenderControl: control }));

const { nojsFullRender } = await import('./ReadyPage');

const SITE = '11111111-1111-4111-8111-111111111111';
const ACCOUNT = '22222222-2222-4222-8222-222222222222';
const CHECK = '33333333-3333-4333-8333-333333333333';

function readOf(kept: boolean, accountId: string | null = ACCOUNT) {
  return {
    kept,
    checkId: CHECK,
    dataset: {
      checks: [{ id: CHECK, site_id: SITE }],
      sites: [{ id: SITE, account_id: accountId }],
    },
  } as unknown as Parameters<typeof nojsFullRender>[0];
}

describe('nojsFullRender: the service-role read behind the full-render control', () => {
  beforeEach(() => {
    admin.mockClear();
    control.mockClear();
  });

  it('an unkept check opens no service-role client and shows no control', async () => {
    expect(await nojsFullRender(readOf(false))).toBeNull();
    expect(admin).not.toHaveBeenCalled();
    expect(control).not.toHaveBeenCalled();
  });

  it('a kept check reads the control for the keeping account and the check’s site', async () => {
    expect(await nojsFullRender(readOf(true))).toEqual({ kind: 'control' });
    expect(admin).toHaveBeenCalledTimes(1);
    expect(control).toHaveBeenCalledWith(
      { tag: 'service-role client' },
      ACCOUNT,
      SITE,
      expect.any(Number),
    );
  });

  it('a read that throws shows no control and never fails the page', async () => {
    control.mockRejectedValueOnce(new Error('down'));
    expect(await nojsFullRender(readOf(true))).toBeNull();
  });
});
