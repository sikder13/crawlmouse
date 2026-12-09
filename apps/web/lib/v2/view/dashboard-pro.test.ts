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

describe('This week, by site', () => {
  it('names a newly blocked scored crawler, a proven fix, or no change', () => {
    // bad-site.json: example-outfitter.com's 30 Oct check opened "Claude-SearchBot is now blocked"
    // (ai_search, scored); nahltech.com's resolved the orphans with fix …14, number 1, verified 30 Oct.
    expect(home().sites.rows.map((r) => [r.host, r.week])).toEqual([
      ['example-outfitter.com', 'Claude-SearchBot blocked'],
      ['nahltech.com', 'Fix 01 proven'],
      ['redbirdaviation.com', 'No change'],
      ['drivepei.ca', 'No change'],
      ['staging.example-outfitter.dev', 'No change'],
    ]);
  });
});

describe('Changes this week', () => {
  const c = home().changes!;

  it('lists the 4 largest of the 6 changes in the latest windows', () => {
    // Windows: example-outfitter.com 4 (two crawlers, a grade note, content), nahltech.com 1,
    // redbirdaviation.com 1 (a new baseline): 6. The grade note folds into the crawler's row.
    expect(c.note).toBe('The 4 largest · all 6 in Changes');
    expect(c.rows.map((r) => r.title)).toEqual([
      'Claude-SearchBot is now blocked on example-outfitter.com',
      'nahltech.com: 3 orphan pages now linked',
      '17 pages changed content on example-outfitter.com',
      'ClaudeBot is now blocked on example-outfitter.com',
    ]);
  });

  it('words each row from the checks: the score move, the pages, when it was found', () => {
    // AI readability total 41 at check …05, 22 at …06; coverage.pages_crawled 214 = pages_affected;
    // detected 10:02Z = 06:02 EDT. nahltech.com technical_seo B 79 at …0b, B+ 84 at …0c.
    expect(c.rows.map((r) => r.line)).toEqual([
      'robots.txt · all 214 pages · AI readability 41 → 22 · found Fri 30 Oct 06:02',
      'Technical SEO B 79 → B+ 84 · proven Fri 30 Oct 06:01',
      'No grade moved',
      'Not scored: ClaudeBot trains models; it does not answer people · same robots.txt rule',
    ]);
  });

  it('links each row where the design does: the fix, the proof, the change', () => {
    expect(c.rows.map((r) => [r.link.label, r.link.href])).toEqual([
      [
        'Open Fix 00',
        '/audit/c0000000-0000-4000-8000-000000000006/fix/f0000000-0000-4000-8000-000000000000',
      ],
      [
        'Open the proof',
        '/audit/c0000000-0000-4000-8000-00000000000c/fix/f0000000-0000-4000-8000-000000000014',
      ],
      [
        'Open the change',
        '/changes?site=50000000-0000-4000-8000-000000000001&change=90000000-0000-4000-8000-000000000004',
      ],
      // ClaudeBot has no fix of its own; the same robots.txt rule's fix removes both blocks.
      [
        'Open Fix 00',
        '/audit/c0000000-0000-4000-8000-000000000006/fix/f0000000-0000-4000-8000-000000000000',
      ],
    ]);
  });
});
