import { beforeEach, describe, expect, it, vi } from 'vitest';

const runFirstLogin = vi.fn();
const claimCheck = vi.fn();
vi.mock('./first-login', () => ({ runFirstLogin: (...a: unknown[]) => runFirstLogin(...a) }));
vi.mock('./claim', () => ({ claimCheck: (...a: unknown[]) => claimCheck(...a) }));

import { afterSignIn } from './landing';
import { noticeLine } from '../v2/copy/notices';
import { claimFromNext, claimNext, decodeOtp, decodeSignup, emailBinding } from './continue-intent';

const CHECK = '0b8c6f8e-3c55-4d1b-9a7a-2f0c4f9d6c11';
const user = {
  id: 'u1',
  email: 'ada@example.com',
  email_confirmed_at: '2026-11-05T12:00:00Z',
  last_sign_in_at: '2026-11-05T12:00:01Z',
};
const report = vi.fn();
const deps = { firstLogin: {} as never, claim: {} as never, report };
const base = {
  user,
  next: undefined,
  boundTo: emailBinding('ada@example.com'),
  signup: null,
  device: 'd',
  ip: '203.0.113.1',
  firstTouch: { utm_source: 'blog', first_seen_at: '2026-11-01T00:00:00Z' },
};

beforeEach(() => {
  runFirstLogin.mockReset().mockResolvedValue({ trial: 'started', siteId: null, events: [] });
  claimCheck.mockReset().mockResolvedValue({ ok: true, siteId: 's' });
  report.mockReset();
});

describe('afterSignIn', () => {
  it('runs the first-login hook with the verified user and the carried values', async () => {
    await afterSignIn(deps, { ...base, signup: { site: 'acme.com' } });
    expect(runFirstLogin).toHaveBeenCalledWith(deps.firstLogin, {
      userId: 'u1',
      email: 'ada@example.com',
      emailConfirmedAt: user.email_confirmed_at,
      lastSignInAt: user.last_sign_in_at,
      device: 'd',
      ip: '203.0.113.1',
      signup: { site: 'acme.com' },
      firstTouch: base.firstTouch,
    });
  });

  it("sends no device and no first touch when the link signs in an address other than the browser's door request (D9)", async () => {
    await afterSignIn(deps, { ...base, boundTo: emailBinding('victim@example.com') });
    expect(runFirstLogin.mock.calls[0]![1]).toMatchObject({
      device: null,
      signup: null,
      firstTouch: null,
    });
  });

  it('sends the device and the first touch when there is no binding (a link opened on another device)', async () => {
    await afterSignIn(deps, { ...base, boundTo: undefined });
    expect(runFirstLogin.mock.calls[0]![1]).toMatchObject({
      device: 'd',
      firstTouch: base.firstTouch,
    });
  });

  it('leaves the destination to the v1 rule when the link was not a Keep', async () => {
    expect(await afterSignIn(deps, { ...base, next: '/r/abc' })).toEqual({
      dest: null,
      events: [],
    });
    expect(claimCheck).not.toHaveBeenCalled();
  });

  it('claims the check a Keep named, after the hook, and lands on the dashboard', async () => {
    const order: string[] = [];
    runFirstLogin.mockImplementation(async () => {
      order.push('hook');
      return { trial: 'started', siteId: null, events: [] };
    });
    claimCheck.mockImplementation(async () => {
      order.push('claim');
      return { ok: true, siteId: 's' };
    });
    const r = await afterSignIn(deps, { ...base, next: claimNext(CHECK) });
    expect(claimCheck).toHaveBeenCalledWith(deps.claim, { checkId: CHECK, userId: 'u1' });
    expect(order).toEqual(['hook', 'claim']);
    expect(r.dest).toBe('/dashboard');
  });

  it('a refused claim lands on the dashboard with its code', async () => {
    claimCheck.mockResolvedValue({ ok: false, status: 409, code: 'expired' });
    expect((await afterSignIn(deps, { ...base, next: claimNext(CHECK) })).dest).toBe(
      '/dashboard?claim=expired',
    );
  });

  describe('a site the plan has no room for is said on the dashboard (note 032, row 9)', () => {
    const FULL = '/dashboard?notice=upgrade_required';
    /** The line the dashboard draws for a landing, on an account of `tier` (dashboard/v2/page.tsx). */
    const said = (dest: string, tier: 'free' | 'pro') =>
      noticeLine(Object.fromEntries(new URL(dest, 'https://x').searchParams), 'UTC', tier)?.text;

    it('a claim refused at the limit lands on the dashboard’s sites-full notice', async () => {
      claimCheck.mockResolvedValue({ ok: false, status: 409, code: 'site_limit' });
      const r = await afterSignIn(deps, { ...base, next: claimNext(CHECK) });
      expect(r.dest).toBe(FULL);
    });

    it('a site named on sign-up that the plan has no room for lands there too, not in silence', async () => {
      runFirstLogin.mockResolvedValue({
        trial: 'not_first',
        siteId: null,
        siteFull: true,
        events: [],
      });
      expect((await afterSignIn(deps, { ...base, signup: { site: 'b.example' } })).dest).toBe(FULL);
    });

    it('a site attached, or none named, keeps the landing the v1 rule decides', async () => {
      runFirstLogin.mockResolvedValue({
        trial: 'not_first',
        siteId: 's',
        siteFull: false,
        events: [],
      });
      expect((await afterSignIn(deps, { ...base, signup: { site: 'b.example' } })).dest).toBeNull();
    });

    it('the dashboard says the add-site form’s sentence there, with the plan that keeps more', () => {
      expect(said(FULL, 'free')).toBe('Free keeps 1 site. Pro keeps 5 sites: Pro is $19 a month.');
      expect(said(FULL, 'pro')).toBe(
        'Pro keeps 5 sites. Agency keeps 25 sites: Agency is $99 a month.',
      );
      // The old landing carried a parameter nothing read.
      expect(said('/dashboard?claim=site_limit', 'free')).toBeUndefined();
    });
  });

  it('a hook or claim that throws is reported with ids only and never fails the sign-in', async () => {
    runFirstLogin.mockRejectedValue(new Error('db'));
    claimCheck.mockRejectedValue(new Error('db'));
    const r = await afterSignIn(deps, { ...base, next: claimNext(CHECK) });
    expect(r.dest).toBe('/dashboard?claim=failed');
    expect(report.mock.calls).toEqual([
      ['first-login-failed', { userId: 'u1' }],
      ['claim-failed', { userId: 'u1' }],
    ]);
  });

  it('another address’s request in this browser carries neither its site nor its claim in', async () => {
    for (const boundTo of [emailBinding('someone-else@example.com'), undefined]) {
      const r = await afterSignIn(deps, {
        ...base,
        boundTo,
        signup: { site: 'acme.com' },
        next: claimNext(CHECK),
      });
      expect(runFirstLogin.mock.lastCall![1]).toMatchObject({ signup: null });
      expect(claimCheck).not.toHaveBeenCalled();
      expect(r.dest).toBeNull();
    }
  });

  it('the binding is the address lowercased and trimmed, and never the address itself', () => {
    expect(emailBinding(' Ada@Example.com ')).toBe(emailBinding('ada@example.com'));
    expect(emailBinding('ada@example.com')).toMatch(/^[0-9a-f]{64}$/);
  });

  it('passes the events the hook produced', async () => {
    const events = [{ name: 'site_added', props: { n: 1 } }];
    runFirstLogin.mockResolvedValue({ trial: 'denied', siteId: 's', events });
    expect((await afterSignIn(deps, base)).events).toEqual(events);
  });
});

describe('continue-intent', () => {
  it('claimFromNext accepts only the exact claim target with a uuid and then=/dashboard', () => {
    expect(claimFromNext(claimNext(CHECK))).toBe(CHECK);
    for (const v of [
      `/api/checks/${CHECK}/claim?then=/r/x`,
      `/api/checks/${CHECK}/claim?then=https://evil.com`,
      `/api/checks/${CHECK}/claim`,
      `/api/checks/not-a-uuid-xxxxxxxxxxxxxxxxxxxxxxxxxxx/claim?then=/dashboard`,
      `//evil.com/api/checks/${CHECK}/claim?then=/dashboard`,
      `/api/checks/${CHECK}/claim?then=/dashboard&x=1`,
      undefined,
      '',
    ]) {
      expect(claimFromNext(v)).toBeNull();
    }
    expect(() => claimNext('x')).toThrow(RangeError);
  });

  it('decodeOtp keeps a well-formed carry, defaults an unknown type, and refuses the rest', () => {
    expect(decodeOtp(JSON.stringify({ kind: 'token_hash', value: 't', type: 'recovery' }))).toEqual(
      {
        kind: 'token_hash',
        value: 't',
        type: 'magiclink',
      },
    );
    expect(decodeOtp(JSON.stringify({ kind: 'code', value: 'c' }))).toEqual({
      kind: 'code',
      value: 'c',
    });
    for (const v of [
      undefined,
      '',
      'nope',
      '[]',
      '{"kind":"x","value":"t"}',
      '{"kind":"code","value":""}',
    ]) {
      expect(decodeOtp(v)).toBeNull();
    }
    expect(decodeOtp(JSON.stringify({ kind: 'code', value: 'x'.repeat(2049) }))).toBeNull();
  });

  it('decodeSignup keeps short strings only', () => {
    expect(decodeSignup(JSON.stringify({ site: 'a.com', tz: 'UTC', extra: 1 }))).toEqual({
      site: 'a.com',
      tz: 'UTC',
    });
    expect(decodeSignup(JSON.stringify({ site: 5, tz: 'x'.repeat(257) }))).toEqual({});
    expect(decodeSignup('not json')).toBeNull();
  });
});

describe('requestCookie', () => {
  it('reads one cookie, decoded, and leaves the body alone', async () => {
    const { requestCookie } = await import('./request-cookie');
    const req = new Request('https://x.test/', {
      method: 'POST',
      headers: { cookie: 'a=1; cm_auth_device=ab%3Dc; b' },
      body: '{"k":1}',
    });
    expect(requestCookie(req, 'cm_auth_device')).toBe('ab=c');
    expect(requestCookie(req, 'missing')).toBeUndefined();
    expect(await req.json()).toEqual({ k: 1 });
  });
});

describe('what the Continue page says (lane e2, screens 27-29)', () => {
  const ENDS = '2026-11-19T12:00:00.000Z';
  const hook = (over: Record<string, unknown>) =>
    runFirstLogin.mockResolvedValue({ siteId: null, siteFull: false, events: [], ...over });

  it('a started trial: its end and the zone to say it in', async () => {
    hook({ trial: 'started', trialEndsAt: ENDS, zone: 'Asia/Kolkata' });
    expect((await afterSignIn(deps, base)).said).toEqual({
      trial: { started: true, endsAt: ENDS, zone: 'Asia/Kolkata' },
    });
  });

  it('a trial the ledger refused: said as refused', async () => {
    hook({ trial: 'denied' });
    expect((await afterSignIn(deps, base)).said).toEqual({ trial: { started: false } });
  });

  it.each(['not_first', 'not_eligible', 'failed', 'no_pepper', 'no_account'] as const)(
    'a trial outcome of %s says nothing about a trial (no cause is invented)',
    async (trial) => {
      hook({ trial });
      expect((await afterSignIn(deps, base)).said).toBeUndefined();
    },
  );

  it('a started trial with no end on record says nothing about it', async () => {
    hook({ trial: 'started' });
    expect((await afterSignIn(deps, base)).said).toBeUndefined();
  });

  it('an attached site: started only when its first check was requested', async () => {
    for (const [firstCheck, started] of [
      ['requested', true],
      ['has_check', false],
      ['paused', false],
      ['capacity', false],
      ['domain_limit', false],
      [null, false],
    ] as const) {
      hook({ trial: 'not_first', site: { host: 'a.example', added: true, firstCheck } });
      expect((await afterSignIn(deps, base)).said).toEqual({
        site: { host: 'a.example', added: true, checkStarted: started },
      });
    }
  });

  it('no room: the host, the limit and the tier, and the no-script landing is unchanged', async () => {
    hook({
      trial: 'not_first',
      siteFull: true,
      site: { host: 'b.example', added: false, limit: 1, tier: 'free' },
    });
    const r = await afterSignIn(deps, base);
    expect(r.said).toEqual({ site: { host: 'b.example', added: false, limit: 1, tier: 'free' } });
    expect(r.dest).toBe('/dashboard?notice=upgrade_required');
  });

  it('a Keep’s claim keeps what the hook said', async () => {
    hook({ trial: 'started', trialEndsAt: ENDS, zone: 'UTC' });
    const r = await afterSignIn(deps, { ...base, next: claimNext(CHECK) });
    expect(r.dest).toBe('/dashboard');
    expect(r.said).toEqual({ trial: { started: true, endsAt: ENDS, zone: 'UTC' } });
  });

  it('a hook that threw says nothing', async () => {
    runFirstLogin.mockRejectedValue(new Error('x'));
    expect((await afterSignIn(deps, base)).said).toBeUndefined();
  });
});
