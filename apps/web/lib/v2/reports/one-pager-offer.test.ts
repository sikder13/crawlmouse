/**
 * Who sees the prospect one-pager's link on an audit (S-540): a reader acting in an Agency account,
 * while the agency features are live. It is an extra on the page, so it never fails it.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { GATES, type Tier } from '../../entitlement-v2';
import type { ViewerResult } from '../account/viewer';
import { onePagerLive, onePagerOfferedTo } from './one-pager-offer';

const on = (tier: Tier) => async () =>
  ({ kind: 'viewer', viewer: { tier, gates: GATES[tier] } }) as unknown as ViewerResult;

afterEach(() => vi.unstubAllEnvs());

describe('who is offered the prospect one-pager', () => {
  it('a reader on Agency, and not one on Pro or Free', async () => {
    expect(await onePagerOfferedTo(on('agency'))).toBe(true);
    expect(await onePagerOfferedTo(on('pro'))).toBe(false);
    expect(await onePagerOfferedTo(on('free'))).toBe(false);
  });

  it.each(['signed_out', 'no_account', 'ambiguous'])('not a reader who is %s', async (kind) => {
    expect(await onePagerOfferedTo(async () => ({ kind, userId: 'u' }) as ViewerResult)).toBe(
      false,
    );
  });

  it('nobody, without throwing, when reading the reader fails', async () => {
    const down = async () => {
      throw new Error('auth down');
    };
    expect(await onePagerOfferedTo(down)).toBe(false);
  });

  it.each(['agency_white_label', 'agency_white_label:coming'])(
    'nobody with V2_HIDE_FEATURES=%s, and the reader is not read',
    async (value) => {
      vi.stubEnv('V2_HIDE_FEATURES', value);
      const load = vi.fn(on('agency'));
      expect(onePagerLive()).toBe(false);
      expect(await onePagerOfferedTo(load)).toBe(false);
      expect(load).not.toHaveBeenCalled();
    },
  );
});
