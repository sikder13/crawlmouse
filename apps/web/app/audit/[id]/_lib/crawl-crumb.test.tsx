/**
 * The check page hands the running crawl the reader's crumb (CTO note 105), and hands none when the
 * route gives none, so the live crawl's props stay as they were for a signed-out reader.
 */
import { isValidElement, type ReactElement } from 'react';
import { describe, expect, it } from 'vitest';
import type { CheckRead } from '../../../../lib/v2/pipeline/public';
import { LiveCrawl } from '../_crawl/LiveCrawl';
import { CheckPage } from './CheckPage';

const read = {
  checkId: '0b0e7a52-5f0b-4b53-9c0e-0d4a3a1f2c11',
  host: 'built-site.test',
  state: 'waiting',
  status: 'running',
  queuedAt: '2026-11-06T10:00:00Z',
  startedAt: '2026-11-06T10:00:05Z',
  progress: null,
  deferredUntil: null,
  kept: true,
} as unknown as CheckRead;

describe('the check page’s crumb for a running check', () => {
  it('passes the Pro reader’s crumb to the live crawl', () => {
    const node = CheckPage({ read, crumb: { label: 'Sites', href: '/dashboard' } });
    expect(isValidElement(node) && node.type).toBe(LiveCrawl);
    expect((node as ReactElement<{ crumb?: unknown }>).props.crumb).toEqual({
      label: 'Sites',
      href: '/dashboard',
    });
  });

  it('passes no crumb when the route gives none', () => {
    const node = CheckPage({ read });
    expect('crumb' in (node as ReactElement<object>).props).toBe(false);
  });

  it('passes the reader’s time zone, and none for a signed-out reader (#653)', () => {
    const props = (zone: string | null) =>
      (CheckPage({ read, zone }) as ReactElement<{ zone?: string }>).props;
    expect(props('America/New_York').zone).toBe('America/New_York');
    expect('zone' in props(null)).toBe(false);
  });
});
