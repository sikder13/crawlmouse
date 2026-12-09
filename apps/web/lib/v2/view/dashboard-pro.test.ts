/**
 * The Pro dashboard's view model (d1/research/v2-dashboard-pro.html, owner-approved). The expected
 * values are the design's own words for the same account at the same moment: its "change" frame is
 * the bad-site fixture at as_of (Fri 30 Oct 06:05 in Indiana), so each string below is read off the
 * file, not off the code it checks.
 */
import { describe, expect, it } from 'vitest';
import { fixture } from '../fixtures';
import { proDashboardView } from './dashboard-pro';

const BAD_ACCOUNT = 'a0000000-0000-4000-8000-000000000001';
const bad = fixture('bad-site');
const at = (now: string, d = bad) => proDashboardView(d, { accountId: BAD_ACCOUNT, now });
const home = () => at(bad.as_of);

describe('Plan use', () => {
  it('reads the design’s four rows for the bad-site account at as_of', () => {
    // 5 sites, 1 a staging copy (staging_of_site_id set): 4 hold a slot of 5. One seat, accepted, of 2.
    expect(home().planUse).toEqual([
      { key: 'sites', label: 'Sites', value: '4 of 5', note: 'A staging site takes no slot' },
      { key: 'seats', label: 'Seats', value: '1 of 2', note: 'An invited seat counts' },
      {
        key: 'rechecks',
        label: 'Re-checks',
        value: '10 a site a day',
        note: 'Yours to ask for, on any site',
      },
      { key: 'renders', label: 'Full renders', value: '10 a month', note: null },
    ]);
  });

  it('counts an invited seat that has not joined, and says "All in use" at the site limit', () => {
    const d = structuredClone(bad);
    d.seats.push({
      ...d.seats[0]!,
      id: 'a0000000-0000-4000-8000-0000000000e1',
      email: 'dev@example-outfitter.com',
      role: 'developer',
      invited_at: '2026-10-30T09:00:00Z',
      accepted_at: null,
    });
    d.sites.push({
      ...d.sites[3]!,
      id: 'a0000000-0000-4000-8000-0000000000e2',
      host: 'outfitter-supply.com',
      staging_of_site_id: null,
    });
    const rows = at(d.as_of, d).planUse;
    expect(rows.find((r) => r.key === 'seats')).toMatchObject({ value: '2 of 2' });
    expect(rows.find((r) => r.key === 'sites')).toMatchObject({
      value: '5 of 5',
      note: 'All in use',
    });
  });
});

describe('Sites table', () => {
  it('names each site’s schedule and next check as the design does', () => {
    const rows = home().sites.rows;
    expect(rows.map((r) => [r.host, r.schedule, r.next])).toEqual([
      ['example-outfitter.com', 'Weekly, Fridays at 06:00', 'Fri 6 Nov, 06:00'],
      ['nahltech.com', 'Weekly, Fridays at 06:00', 'Fri 6 Nov, 06:00'],
      ['redbirdaviation.com', 'Weekly, Fridays at 06:00', 'Fri 6 Nov, 06:00'],
      ['drivepei.ca', 'Weekly, Fridays at 06:00', 'Fri 6 Nov, 06:00'],
      ['staging.example-outfitter.dev', 'On each deploy · staging', 'At the next deploy'],
    ]);
  });

  it('shows each site’s latest grades, letter and score', () => {
    const rows = home().sites.rows;
    // The design's scores are illustrative (F 22.5, A 97.5); these are bad-site.json's latest
    // finished check per site, read off the file: the scheduled checks of 30 Oct, and the staging
    // copy's deploy check of 29 Oct.
    expect(rows.map((r) => [r.seo?.letter, r.seo?.score, r.ai?.letter, r.ai?.score])).toEqual([
      ['B', 79, 'F', 22],
      ['B+', 84, 'A', 93],
      ['B-', 74, 'B', 78],
      ['B-', 73, 'C', 66],
      ['A-', 86, 'A-', 88],
    ]);
  });

  it('heads the table with the last and next check days', () => {
    expect(home().sites.line).toBe('Checked Fri 30 Oct · next Fri 6 Nov');
  });
});
