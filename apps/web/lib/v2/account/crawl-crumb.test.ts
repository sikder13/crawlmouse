/**
 * The crumb the running page draws for this request's reader (CTO note 105). It is cosmetic, so it
 * never fails the page: any error, and any reader who is not signed in to one account, reads as
 * "Free audit".
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import type { ViewerResult } from './viewer';
import { crumbForViewer } from './crawl-crumb';

const viewerOn = (tier: 'free' | 'pro' | 'agency') =>
  ({ kind: 'viewer', viewer: { tier } }) as unknown as ViewerResult;

describe('the crumb for this request’s reader', () => {
  it('is "Free audit" for a reader signed out, with no account, or with several and none chosen', async () => {
    for (const result of [
      { kind: 'signed_out' },
      { kind: 'no_account', userId: 'u' },
      { kind: 'ambiguous', userId: 'u' },
    ] as ViewerResult[]) {
      expect(await crumbForViewer(async () => result)).toEqual({ label: 'Free audit', href: '/' });
    }
  });

  it('is "Free audit" for a reader on Free, "Sites" on Pro, "Clients" on Agency', async () => {
    expect(await crumbForViewer(async () => viewerOn('free'))).toEqual({
      label: 'Free audit',
      href: '/',
    });
    expect(await crumbForViewer(async () => viewerOn('pro'))).toEqual({
      label: 'Sites',
      href: '/dashboard',
    });
    expect(await crumbForViewer(async () => viewerOn('agency'))).toEqual({
      label: 'Clients',
      href: '/agency',
    });
  });

  it('is "Free audit" when reading the reader fails, and does not throw', async () => {
    expect(
      await crumbForViewer(async () => {
        throw new Error('auth down');
      }),
    ).toEqual({ label: 'Free audit', href: '/' });
  });
});
