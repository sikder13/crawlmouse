/**
 * The running page's breadcrumb names where the reader came from (CTO note 105): "Free audit" for a
 * reader with no paid account, and for a signed-in reader on a paid plan the first link of their own
 * rail, with no plan word. The paid hrefs are pinned against the rail itself, so the crumb cannot
 * point somewhere the rail does not.
 */
import { describe, expect, it } from 'vitest';
import { ACCOUNT_NAV, AGENCY_NAV } from './account-actions';
import { FREE_AUDIT_CRUMB, crawlCrumb } from './crawl';

describe('the running page’s breadcrumb', () => {
  it('reads "Free audit", linking to the home page, for a reader signed out or with no account', () => {
    expect(crawlCrumb(null)).toEqual({ label: 'Free audit', href: '/' });
    expect(FREE_AUDIT_CRUMB).toEqual({ label: 'Free audit', href: '/' });
  });

  it('reads "Free audit" for a reader signed in on Free', () => {
    expect(crawlCrumb('free')).toEqual({ label: 'Free audit', href: '/' });
  });

  it('reads "Sites", linking to the dashboard, for a reader signed in on Pro: the rail’s own link', () => {
    expect(crawlCrumb('pro')).toEqual({ label: 'Sites', href: '/dashboard' });
    expect(crawlCrumb('pro')).toEqual(ACCOUNT_NAV[0]);
  });

  it('reads the agency rail’s first link, "Clients", for a reader on Agency', () => {
    expect(crawlCrumb('agency')).toEqual({ label: 'Clients', href: '/agency' });
    expect(crawlCrumb('agency')).toEqual(AGENCY_NAV[0]);
  });

  it('never names a plan on a paid reader’s crumb', () => {
    for (const tier of ['pro', 'agency'] as const) {
      expect(crawlCrumb(tier).label).not.toMatch(/free|pro|agency|plan/i);
    }
  });
});
