import { describe, it, expect, vi, beforeEach } from 'vitest';

const { capture, get_property } = vi.hoisted(() => ({
  capture: vi.fn(),
  get_property: vi.fn(),
}));
vi.mock('posthog-js', () => ({ default: { capture, get_property } }));

// Force the "browser" branch of the `typeof window` guard inside track/trackRaw.
vi.stubGlobal('window', {});

import {
  browserIsIdentified,
  INSTANT_CAPTURE,
  track,
  trackRaw,
  beforeSend,
  beforeSendSampler,
  beforeSendSanitiser,
  clientGlobalProperties,
  registerGlobalProperties,
} from './analytics';

type CR = Parameters<typeof beforeSendSampler>[0];

beforeEach(() => capture.mockClear());

const UUID = '3f2b9c1e-8d4a-4b6f-9a1c-2e7d5f0b8c3a';

describe('track', () => {
  it('forwards a typed funnel event to posthog.capture with the exact name + props', () => {
    track('audit-submitted', { domain: 'example.com' });
    expect(capture).toHaveBeenCalledTimes(1);
    expect(capture).toHaveBeenCalledWith('audit-submitted', { domain: 'example.com' });
  });

  it('sends email-captured and email_captured once each per call (A-1)', () => {
    track('email-captured', {});
    expect(capture.mock.calls).toEqual([
      ['email-captured', {}],
      ['email_captured', {}],
    ]);
    capture.mockClear();
    track('email-captured', { source: 'wait' });
    expect(capture.mock.calls).toEqual([
      ['email-captured', { source: 'wait' }],
      ['email_captured', { source: 'wait' }],
    ]);
  });

  it('sends a camelCase property under its snake_case name too, for one release', () => {
    track('audit-completed', { grade: 'B', coveragePct: 80, blockRate: 0.1 });
    track('upgrade_clicked', { returnTo: '/dashboard' });
    expect(capture.mock.calls).toEqual([
      [
        'audit-completed',
        { grade: 'B', coveragePct: 80, coverage_pct: 80, blockRate: 0.1, block_rate: 0.1 },
      ],
      ['upgrade_clicked', { returnTo: '/dashboard', return_to: '/dashboard' }],
    ]);
  });

  it('drops an auditId that is a check id, and sends any other as audit_ref', () => {
    track('csv-download', { auditId: UUID });
    track('reaudit_clicked', { auditId: 'legacy-7' });
    expect(capture.mock.calls).toEqual([
      ['csv-download', {}],
      ['reaudit_clicked', { audit_ref: 'legacy-7' }],
    ]);
    expect(JSON.stringify(capture.mock.calls)).not.toContain(UUID);
  });

  it('sends an instant event at once as a beacon, and leaves the others to the batch queue (A-2)', () => {
    expect(INSTANT_CAPTURE).toEqual({ send_instantly: true, transport: 'sendBeacon' });
    track('keep_clicked', { from: 'result', check_ref: 'r' }, { instant: true });
    track('result_viewed', { variant: 'issues' });
    track('email-captured', { source: 'keep' }, { instant: true });
    expect(capture.mock.calls).toEqual([
      ['keep_clicked', { from: 'result', check_ref: 'r' }, INSTANT_CAPTURE],
      ['result_viewed', { variant: 'issues' }],
      ['email-captured', { source: 'keep' }, INSTANT_CAPTURE],
      ['email_captured', { source: 'keep' }, INSTANT_CAPTURE],
    ]);
  });
});

describe('browserIsIdentified (A-2)', () => {
  it('is true only for a browser PostHog has identified', () => {
    get_property.mockReturnValueOnce('identified');
    expect(browserIsIdentified()).toBe(true);
    get_property.mockReturnValueOnce('anonymous');
    expect(browserIsIdentified()).toBe(false);
    get_property.mockImplementationOnce(() => {
      throw new Error('not loaded');
    });
    expect(browserIsIdentified()).toBe(false);
  });
});

describe('beforeSendSanitiser (A-1)', () => {
  it('rewrites the addresses in properties, $set and $set_once', () => {
    const cr = {
      event: '$pageview',
      properties: {
        $current_url: `https://crawlmouse.com/audit/${UUID}?token=t&utm_source=x`,
        $pathname: `/audit/${UUID}`,
        $referrer: `https://crawlmouse.com/sites/${UUID}`,
        app_env: 'production',
      },
      $set: { $current_url: `https://crawlmouse.com/sites/${UUID}` },
      $set_once: {
        $initial_current_url: `https://crawlmouse.com/audit/${UUID}?code=c`,
        $initial_referrer: '$direct',
      },
    } as unknown as CR;
    const out = beforeSendSanitiser(cr)!;
    expect(out.properties).toEqual({
      $current_url: 'https://crawlmouse.com/audit/~?utm_source=x',
      $pathname: '/audit/~',
      $referrer: 'https://crawlmouse.com/sites/~',
      app_env: 'production',
    });
    expect(out.$set).toEqual({ $current_url: 'https://crawlmouse.com/sites/~' });
    expect(out.$set_once).toEqual({
      $initial_current_url: 'https://crawlmouse.com/audit/~',
      $initial_referrer: '$direct',
    });
    expect(JSON.stringify(out)).not.toContain(UUID);
  });

  it('passes null through', () => {
    expect(beforeSendSanitiser(null)).toBeNull();
  });
});

describe('beforeSend', () => {
  it('still drops a sampled event, and sanitises a kept one', () => {
    const roll = vi.spyOn(Math, 'random').mockReturnValue(0.9);
    expect(beforeSend({ event: '$autocapture', properties: {} } as unknown as CR)).toBeNull();
    roll.mockRestore();
    const kept = beforeSend({
      event: 'audit-submitted',
      properties: { $pathname: `/audit/${UUID}` },
    } as unknown as CR);
    expect(kept!.properties.$pathname).toBe('/audit/~');
  });
});

describe('clientGlobalProperties (A-1)', () => {
  it.each([
    ['crawlmouse.com', 'production'],
    ['www.crawlmouse.com', 'production'],
    ['WWW.CRAWLMOUSE.COM', 'production'],
    ['crawlmouse-git-x.vercel.app', 'preview'],
    ['localhost', 'preview'],
    ['crawlmouse.com.evil.example', 'preview'],
  ])('%s is app_env %s', (host, env) => {
    expect(clientGlobalProperties(host, '', undefined).app_env).toBe(env);
  });

  it('carries the short sha as app_version when the build has one, and omits it when not', () => {
    const sha = '0123456789abcdef0123456789abcdef01234567';
    expect(clientGlobalProperties('crawlmouse.com', '', sha)).toEqual({
      app_env: 'production',
      app_version: '0123456',
    });
    expect(clientGlobalProperties('crawlmouse.com', '', undefined)).not.toHaveProperty(
      'app_version',
    );
    expect(clientGlobalProperties('crawlmouse.com', '', '')).not.toHaveProperty('app_version');
  });

  it('is internal only with the cookie cm_internal=1', () => {
    expect(clientGlobalProperties('crawlmouse.com', 'a=1; cm_internal=1', undefined).internal).toBe(
      true,
    );
    for (const c of ['', 'cm_internal=0', 'cm_internal=10', 'xcm_internal=1', 'a=cm_internal=1']) {
      expect(clientGlobalProperties('crawlmouse.com', c, undefined), c).not.toHaveProperty(
        'internal',
      );
    }
  });

  it('registers the globals and unregisters the ones left out', () => {
    const ph = { register: vi.fn(), unregister: vi.fn() };
    registerGlobalProperties(ph, { app_env: 'preview' });
    expect(ph.register).toHaveBeenCalledWith({ app_env: 'preview' });
    expect(ph.unregister.mock.calls).toEqual([['app_version'], ['internal']]);
    ph.unregister.mockClear();
    registerGlobalProperties(ph, { app_env: 'production', app_version: 'abc1234', internal: true });
    expect(ph.unregister).not.toHaveBeenCalled();
  });

  it('does not throw for a client without register/unregister, or whose calls throw', () => {
    expect(registerGlobalProperties({}, { app_env: 'preview' })).toBe(false);
    const boom = () => {
      throw new Error('boom');
    };
    expect(
      registerGlobalProperties({ register: boom, unregister: boom }, { app_env: 'preview' }),
    ).toBe(false);
    const unregister = vi.fn();
    expect(registerGlobalProperties({ unregister }, { app_env: 'preview' })).toBe(false);
    expect(unregister).toHaveBeenCalledTimes(2);
    expect(
      registerGlobalProperties({ register: vi.fn(), unregister: vi.fn() }, { app_env: 'preview' }),
    ).toBe(true);
  });
});

describe('trackRaw', () => {
  it('forwards an arbitrary event name (escape hatch)', () => {
    trackRaw('some-custom-event', { a: 1 });
    expect(capture).toHaveBeenCalledWith('some-custom-event', { a: 1 });
  });
});

describe('beforeSendSampler', () => {
  it('passes null through unchanged', () => {
    expect(beforeSendSampler(null)).toBeNull();
  });

  it('keeps a funnel event regardless of the internal sample roll', () => {
    const cr = { event: 'audit-submitted' } as Parameters<typeof beforeSendSampler>[0];
    expect(beforeSendSampler(cr)).toBe(cr);
  });

  // beforeSendSampler calls shouldSendEvent(cr.event, Math.random()); Math.random is not injectable,
  // so stub it to make the sampled drop/keep deterministic (otherwise ~1-in-10 spurious).
  it('drops a sampled event when the stubbed roll exceeds the rate, keeps it when under', () => {
    const sampled = { event: '$autocapture' } as Parameters<typeof beforeSendSampler>[0];
    const roll = vi.spyOn(Math, 'random').mockReturnValue(0.9); // 0.9 >= 0.1 → dropped
    expect(beforeSendSampler(sampled)).toBeNull();
    roll.mockReturnValue(0.05); // 0.05 < 0.1 → kept
    expect(beforeSendSampler(sampled)).toBe(sampled);
    roll.mockRestore();
  });
});
