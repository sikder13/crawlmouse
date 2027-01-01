import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { refuseBilling } from './refusal-page';

const SITE = 'https://crawlmouse.com';
const from = (type: string) =>
  new Request(`${SITE}/api/billing/checkout`, {
    method: 'POST',
    headers: { origin: SITE, 'content-type': type },
  });
const FORM = from('application/x-www-form-urlencoded');

beforeEach(() => {
  vi.stubEnv('V2_CHECKS_PUBLIC', '1');
  vi.stubEnv('NEXT_PUBLIC_BASE_URL', SITE);
});
afterEach(() => vi.unstubAllEnvs());

describe('refuseBilling', () => {
  it.each([
    [409, 'subscription_open', `${SITE}/settings/plan?billing=subscription_open`],
    [503, 'billing_unavailable', `${SITE}/settings/plan?billing=billing_unavailable`],
    [403, 'not_owner', '/dashboard?notice=plan_owner_only'],
    [409, 'account_ambiguous', '/dashboard?notice=account_ambiguous'],
    [401, 'auth_required', `${SITE}/login?next=%2Fsettings%2Fplan`],
  ] as const)('a form refused %i %s goes to a page', (status, code, location) => {
    const res = refuseBilling(FORM, status, code);
    expect([res.status, res.headers.get('location')]).toEqual([303, location]);
  });

  it('a script gets the status and the code', async () => {
    const res = refuseBilling(from('application/json'), 409, 'subscription_open', {
      next: 'portal',
    });
    expect([res.status, await res.json()]).toEqual([
      409,
      { error: 'subscription_open', next: 'portal' },
    ]);
  });

  it('with the pages not served, a form gets it too', () => {
    vi.stubEnv('V2_CHECKS_PUBLIC', '');
    expect(refuseBilling(FORM, 409, 'plan_held').status).toBe(409);
  });
});
