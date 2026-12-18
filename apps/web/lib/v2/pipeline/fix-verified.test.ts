import { describe, expect, it, vi } from 'vitest';
import { hoursBetween, sendFixVerified, type VerifiedFacts } from './fix-verified';

// S-14: `fix_verified` is sent once per fix a fix re-check confirmed, and never otherwise.

const facts = (trigger: string | null): VerifiedFacts => ({
  trigger,
  plan: 'pro',
  hours: new Map([['f1', 26.5]]),
});

describe('sendFixVerified (S-14)', () => {
  it('sends one fix_verified per fix a fix re-check confirmed, with type, hours and plan', async () => {
    const send = vi.fn(async () => undefined);
    const n = await sendFixVerified(
      'c1',
      'a1',
      [{ fix_id: 'f1', type: 'orphan_pages' }],
      send,
      async () => facts('fix_recheck'),
    );
    expect(n).toBe(1);
    expect(send).toHaveBeenCalledWith('fix_verified', 'a1', {
      finding_type: 'orphan_pages',
      hours_to_fix: 26.5,
      plan: 'pro',
    });
  });

  it('sends nothing when the re-check verified no fix (it failed or was unavailable)', async () => {
    const send = vi.fn(async () => undefined);
    const read = vi.fn(async () => facts('fix_recheck'));
    expect(await sendFixVerified('c1', 'a1', [], send, read)).toBe(0);
    expect(read).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it('sends nothing for a verification by a check that is not a fix re-check', async () => {
    const send = vi.fn(async () => undefined);
    expect(
      await sendFixVerified('c1', 'a1', [{ fix_id: 'f1', type: 'orphan_pages' }], send, async () =>
        facts('manual'),
      ),
    ).toBe(0);
    expect(send).not.toHaveBeenCalled();
  });

  it('a failed read never throws and sends nothing', async () => {
    const send = vi.fn(async () => undefined);
    expect(
      await sendFixVerified(
        'c1',
        'a1',
        [{ fix_id: 'f1', type: 'orphan_pages' }],
        send,
        async () => {
          throw new Error('read failed');
        },
      ),
    ).toBe(0);
    expect(send).not.toHaveBeenCalled();
  });

  it('hours_to_fix is hours to one decimal, never negative', () => {
    expect(hoursBetween('2026-12-01T00:00:00Z', '2026-12-02T02:30:00Z')).toBe(26.5);
    expect(hoursBetween('2026-12-02T00:00:00Z', '2026-12-01T00:00:00Z')).toBe(0);
  });
});

// The PostHog harness: the payloads the real server sender would post.
const posted = vi.hoisted(
  () => [] as { event: string; distinct_id: string; properties: Record<string, unknown> }[],
);
vi.mock('server-only', () => ({}));
vi.mock('@/lib/analytics-server', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/analytics-server')>();
  return {
    ...real,
    captureServerEvent: (
      cookie: string | null,
      event: Parameters<typeof real.captureServerEvent>[1],
    ) =>
      real.captureServerEvent(
        cookie,
        event,
        async (payload) => {
          posted.push(payload as (typeof posted)[number]);
        },
        async () => false,
      ),
  };
});

describe('fix_verified in the PostHog payload (S-14)', () => {
  it('posts fix_verified with finding_type, hours_to_fix and plan for a confirmed fix', async () => {
    posted.length = 0;
    await sendFixVerified(
      'c1',
      'a1',
      [{ fix_id: 'f1', type: 'orphan_pages' }],
      undefined,
      async () => facts('fix_recheck'),
    );
    const ours = posted.filter((p) => p.event === 'fix_verified');
    expect(ours).toHaveLength(1);
    expect(ours[0]!.distinct_id).toBe('account:a1');
    expect(ours[0]!.properties).toMatchObject({
      finding_type: 'orphan_pages',
      hours_to_fix: 26.5,
      plan: 'pro',
    });
  });

  it('posts nothing when the re-check confirmed no fix', async () => {
    posted.length = 0;
    await sendFixVerified('c1', 'a1', [], undefined, async () => facts('fix_recheck'));
    expect(posted.filter((p) => p.event === 'fix_verified')).toEqual([]);
  });
});
