/**
 * The Pro dashboard's view model (d1/research/v2-dashboard-pro.html, owner-approved). The expected
 * values are the design's own words for the same account at the same moment: its "change" frame is
 * the bad-site fixture at as_of (Fri 30 Oct 06:05 in Indiana), so each string below is read off the
 * file, not off the code it checks.
 */
import { describe, expect, it, vi } from 'vitest';
import { fixture } from '../fixtures';
import { fixesAsOf } from '../dataset-lookups';
import { estimateRecord, PARTS } from './ai-estimate-records';
import { proDashboardView } from './dashboard-pro';
import { PRO_DASHBOARD_COPY } from '../copy/dashboard-pro';

const BAD_ACCOUNT = 'a0000000-0000-4000-8000-000000000001';
const bad = fixture('bad-site');
const at = (now: string, d = bad) => proDashboardView(d, { accountId: BAD_ACCOUNT, now });
const home = () => at(bad.as_of);

describe('Plan use', () => {
  it('reads the design’s four rows for the bad-site account at as_of', () => {
    // 5 sites, 1 a staging copy (staging_of_site_id set): 4 hold a slot of 5. One seat, accepted, of 2.
    expect(home().planUse).toEqual([
      {
        key: 'sites',
        label: 'Sites',
        value: '4 of 5',
        note: 'A staging site takes no slot',
        meter: { used: 4, limit: 5 },
      },
      {
        key: 'seats',
        label: 'Seats',
        value: '1 of 2',
        note: 'An invited seat counts',
        meter: { used: 1, limit: 2 },
      },
      {
        key: 'rechecks',
        label: 'Re-checks',
        value: '10 a site a day',
        note: 'Yours to ask for, on any site',
        meter: null,
      },
      { key: 'renders', label: 'Full renders', value: '10 a month', note: null, meter: null },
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
      ['example-outfitter.com', 'Weekly, Fridays around 06:00 EST', 'Fri 6 Nov around 06:00 EST'],
      ['nahltech.com', 'Weekly, Fridays around 06:00 EST', 'Fri 6 Nov around 06:00 EST'],
      ['redbirdaviation.com', 'Weekly, Fridays around 06:00 EST', 'Fri 6 Nov around 06:00 EST'],
      ['drivepei.ca', 'Weekly, Fridays around 06:00 EST', 'Fri 6 Nov around 06:00 EST'],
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

  it('gives each row its actions, the audit ones on the site’s latest result', () => {
    const [row] = home().sites.rows;
    expect(row!.actions.map((a) => [a.label, a.method, a.href])).toEqual([
      ['Open latest audit', 'get', '/audit/c0000000-0000-4000-8000-000000000006/overview'],
      ['Link map', 'get', '/audit/c0000000-0000-4000-8000-000000000006/map'],
      ['Fixes', 'get', '/sites/50000000-0000-4000-8000-000000000001?fixes=all#fixes'],
      ['Report', 'get', '/reports?site=50000000-0000-4000-8000-000000000001'],
      ['Run check', 'post', '/api/sites/50000000-0000-4000-8000-000000000001/checks'],
      ['Monitoring', 'get', '/alerts'],
    ]);
    // The route takes no field but `full_render`.
    expect(row!.actions.map((a) => a.fields)).toEqual(Array(6).fill({}));
  });

  it('offers no audit page for a site with no result yet', () => {
    const d = structuredClone(bad);
    d.sites.push({
      ...d.sites[3]!,
      id: '50000000-0000-4000-8000-0000000000e7',
      host: 'new.example',
    });
    const row = at(d.as_of, d).sites.rows.find((r) => r.host === 'new.example')!;
    expect(row.actions.map((a) => a.label)).toEqual(['Report', 'Run check', 'Monitoring']);
  });

  it('adds no action for a cancelled check (issue #565)', () => {
    const d = structuredClone(bad);
    const row = () => at(d.as_of, d).sites.rows[0]!;
    const before = row().actions;
    d.checks.push({
      ...structuredClone(d.checks.find((c) => c.status === 'finished')!),
      id: 'c0000000-0000-4000-8000-0000000000e9',
      site_id: d.sites[0]!.id,
      status: 'failed',
      failure_reason: 'canceled',
      queued_at: d.as_of,
      started_at: d.as_of,
      finished_at: d.as_of,
      tested_at: null,
    });
    expect(row().actions).toEqual(before);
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
      ['nahltech.com', 'Fix 1 proven'],
      ['redbirdaviation.com', 'No change'],
      ['drivepei.ca', 'No change'],
      ['staging.example-outfitter.dev', 'No change'],
    ]);
  });

  it('draws each cell as the design’s pill: blocked bad, proven ok, no change neutral', () => {
    expect(home().sites.rows.map((r) => r.weekTone)).toEqual([
      'bad',
      'ok',
      'neutral',
      'neutral',
      'neutral',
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
        'Open Fix 0',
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
        'Open Fix 0',
        '/audit/c0000000-0000-4000-8000-000000000006/fix/f0000000-0000-4000-8000-000000000000',
      ],
    ]);
  });
});

describe('"Open the change" where the reader has the Timeline', () => {
  it('leads to the day of that change on the Timeline of its site', () => {
    vi.stubEnv('V2_MONITORING_UI', '1');
    const { headline, changes } = home();
    vi.unstubAllEnvs();
    const site = '50000000-0000-4000-8000-000000000001';
    const links = [...headline.actions, ...changes!.rows.map((r) => r.link)].filter(
      (a) => a.label === 'Open the change',
    );
    expect(links).toHaveLength(2);
    for (const { href } of links) {
      const url = new URL(href, 'https://crawlmouse.com');
      expect([url.pathname, url.searchParams.get('site')]).toEqual(['/timeline', site]);
      expect(url.hash).toBe(`#change-${url.searchParams.get('change')}`);
    }
  });
});

describe('Headline', () => {
  it('a scored crawler newly blocked: the design’s "change" frame, from bad-site.json', () => {
    const h = home().headline;
    expect(h.situation).toBe('change');
    // Check …06 finished 10:02Z = 06:02 EDT, scheduled. AI total 41 → 22; fix …00 effort 5 minutes.
    expect(h.meta).toBe('Fri 30 Oct 2026 · 06:02 EDT · weekly check');
    expect(h.title).toBe('Claude-SearchBot is now blocked on example-outfitter.com.');
    expect(h.lead).toBe(
      'A new robots.txt rule blocks it on every page. AI readability fell from 41 to 22. Removing the rule takes about 5 minutes.',
    );
    expect(h.actions.map((a) => [a.label, a.primary])).toEqual([
      ['Open Fix 0', true],
      ['Open the change', false],
    ]);
    // Check …05 (Thu 29 Oct): Claude-SearchBot allowed_thin, AI D 41, SEO B+ 80; robots.txt changed
    // 23:40Z = 19:40 EDT, adding the three lines in cause.diff.added.
    expect(h.evidence).toEqual({
      title: 'Thu 29 Oct → Fri 30 Oct',
      rows: [
        {
          label: 'Claude-SearchBot',
          value: 'Allowed → Blocked',
          note: 'Added to robots.txt Thu 29 Oct 19:40: User-agent: ClaudeBot · User-agent: Claude-SearchBot · Disallow: /',
        },
        { label: 'AI readability', value: 'D 41 → F 22', note: null },
        { label: 'Technical SEO', value: 'B+ 80 → B 79', note: null },
        {
          label: 'ClaudeBot',
          value: 'Allowed → Blocked',
          note: 'Same rule. Not scored: it trains models and does not answer people',
        },
      ],
    });
  });

  it('a proven fix reopened by a later check: the "regressed" frame, ahead of a blocked crawler', () => {
    // Fix …14 (nahltech.com, 3 orphan pages) was marked done 28 Oct and verified by check …0c on
    // 30 Oct at B+ 84. A check on Fri 6 Nov 11:01Z (06:01 EST, after the 1 Nov clock change) reopens
    // it at B 79: the alert rule's regression.
    const d = structuredClone(bad);
    d.accounts[0]!.state = 'pro';
    d.accounts[0]!.state_history.push({ state: 'pro', since: '2026-11-02T09:00:00Z' });
    const proven = d.checks.find((c) => c.id.endsWith('0c'))!;
    const earlier = d.checks.find((c) => c.id.endsWith('0b'))!;
    const later = {
      ...structuredClone(proven),
      id: 'c0000000-0000-4000-8000-0000000000e1',
      previous_check_id: proven.id,
      queued_at: '2026-11-06T11:00:00Z',
      started_at: '2026-11-06T11:00:05Z',
      finished_at: '2026-11-06T11:01:30Z',
      tested_at: '2026-11-06T11:01:30Z',
      technical_seo: structuredClone(earlier.technical_seo),
    };
    d.checks.push(later);
    d.fix_events.push({
      id: 'b0000000-0000-4000-8000-0000000000e1',
      fix_id: 'f0000000-0000-4000-8000-000000000014',
      at: later.finished_at,
      kind: 'reopened',
      check_id: later.id,
    });
    const resolved = d.changes.find((c) => c.id.endsWith('005'))!;
    d.changes.push({
      ...structuredClone(resolved),
      id: '90000000-0000-4000-8000-0000000000e1',
      check_id: later.id,
      previous_check_id: proven.id,
      detected_at: later.finished_at,
      kind: 'opened',
      severity: 'bad',
      summary: '3 orphan pages on nahltech.com have no link in',
      grade_deltas: [
        { grade: 'technical_seo', from_score: 84, to_score: 79, from_grade: 'B+', to_grade: 'B' },
      ],
      cause: null,
      notified: null,
    });
    const h = at('2026-11-06T12:00:00Z', d).headline;
    expect(h.situation).toBe('regressed');
    expect(h.meta).toBe('Fri 6 Nov 2026 · 06:01 EST · weekly check');
    expect(h.title).toBe('A fix you marked done has regressed on nahltech.com.');
    expect(h.lead).toBe(
      '3 orphan pages on nahltech.com have no link in. Technical SEO fell from B+ 84 back to B 79.',
    );
    expect(h.actions.map((a) => [a.label, a.primary])).toEqual([
      ['Open Fix 1', true],
      ['Open the change', false],
    ]);
    const fix = d.fixes.find((f) => f.id.endsWith('014'))!;
    expect(h.evidence).toEqual({
      title: `Fix 1 · ${fix.title}`,
      rows: [
        { label: 'Proven · Fri 30 Oct', value: 'Technical SEO B+ 84', note: null },
        {
          label: 'Now · Fri 6 Nov',
          value: 'Technical SEO B 79',
          note: `${fix.affected_pages} ${fix.affected_pages === 1 ? 'page' : 'pages'} affected`,
        },
      ],
    });
  });

  it('a fix proven, when no crawler was blocked: the "proven" frame', () => {
    const d = structuredClone(bad);
    d.changes = d.changes.filter((c) => c.subject !== 'crawler_access');
    const h = at(d.as_of, d).headline;
    expect(h.situation).toBe('proven');
    // Fix …14 marked done 28 Oct 15:20Z (Wed 28 Oct); technical_seo B 79 at …0b → B+ 84 at …0c.
    expect(h.title).toBe('Fixed, and proven: nahltech.com: 3 orphan pages now linked.');
    expect(h.lead).toBe(
      'You marked Fix 1 done on Wed 28 Oct. Technical SEO rose from B 79 to B+ 84.',
    );
    expect(h.actions.map((a) => a.label)).toEqual(['Open the proof']);
  });

  it('a quiet week names the top open fix and each site', () => {
    const d = structuredClone(bad);
    const latest = new Set(['…06', '…0c', '…16'].map((s) => s.slice(1)));
    d.changes = d.changes.filter((c) => !latest.has(c.check_id!.slice(-2)));
    const h = at(d.as_of, d).headline;
    expect(h.situation).toBe('quiet');
    expect(h.title).toBe('Nothing new on your 5 sites this week.');
    // Fix …01 has rank 1 on example-outfitter.com: "Let GPTBot and PerplexityBot through Cloudflare".
    expect(h.lead).toBe(
      'Friday’s checks found no change. Your top open fix is still Fix 1 on example-outfitter.com: Let GPTBot and PerplexityBot through Cloudflare.',
    );
    expect(h.evidence!.rows.map((r) => r.value)).toEqual(Array(5).fill('No change'));
  });

  it('a trial in its last 3 days leads with keeping Pro', () => {
    // Trial began 25 Oct 02:41Z = Sat 24 Oct (day 1) and ends 8 Nov 02:41Z = Sat 7 Nov in Indiana.
    // Wed 4 Nov is 3 days before the end, and day 12 counted from the start. (The design's trial3
    // frame says "day 11"; its day1 frame calls Sat 24 Oct "day 1". This follows the latter.)
    const h = at('2026-11-04T15:00:00Z').headline;
    expect(h.situation).toBe('trial3');
    expect(h.meta).toBe('Wed 4 Nov 2026 · Pro trial, day 12 of 14');
    expect(h.title).toBe('Your Pro trial ends on Sat 7 Nov.');
    expect(h.actions.map((a) => a.label)).toEqual([
      'Keep Pro, $19 a month',
      'Keep Pro, $190 a year',
    ]);
  });

  it('a trial 4 days before its end does not lead with keeping Pro', () => {
    // Tue 3 Nov: 4 calendar days before Sat 7 Nov, one past the last-3-days line.
    const h = at('2026-11-03T15:00:00Z').headline;
    expect(h.situation).not.toBe('trial3');
  });

  it('the trial day is read from trial_ends_at, not from when the trial began', () => {
    const d = structuredClone(bad);
    // A history that says the trial began a week later moves nothing: the end date decides.
    for (const h of d.accounts[0]!.state_history)
      if (h.state === 'pro_trial') h.since = '2026-11-01T02:41:00Z';
    expect(at('2026-11-04T15:00:00Z', d).headline.meta).toBe(
      'Wed 4 Nov 2026 · Pro trial, day 12 of 14',
    );
  });

  it('a failed payment leads, with the 7-day grace and the billing portal', () => {
    const d = structuredClone(bad);
    d.accounts[0]!.state = 'past_due';
    d.accounts[0]!.state_history.push({ state: 'past_due', since: '2026-10-30T09:00:00Z' });
    const h = at(d.as_of, d).headline;
    expect(h.situation).toBe('payfail');
    expect(h.title).toBe('Your payment of $19 did not go through.');
    // 30 Oct 09:00Z + 7 days = 6 Nov 09:00Z, Fri 6 Nov in Indiana.
    expect(h.lead).toBe(
      'Pro stays on for 7 days, until Fri 6 Nov 2026. Update the card before then to keep it.',
    );
    expect(h.actions).toEqual([
      { label: 'Manage billing', href: '/api/billing/portal', primary: true, post: true },
    ]);
  });
});

describe('Getting started', () => {
  /** The trial and seat from 02:30Z, so the minutes before the first site (02:31:40Z) are viewable. */
  const early = () => {
    const d = structuredClone(bad);
    d.accounts[0]!.state_history[0]!.since = '2026-10-25T02:30:00Z';
    d.seats[0]!.accepted_at = '2026-10-25T02:30:00Z';
    return d;
  };
  const lines = (g: ReturnType<typeof home>['gettingStarted']) =>
    g!.steps.map((s) => [s.title, s.line, s.done, s.action?.label ?? null]);

  it('before any site: 0 of 4, and "Add a site" opens the add-site card', () => {
    const d = early();
    const g = at('2026-10-25T02:31:00Z', d).gettingStarted;
    expect(g!.note).toBe('0 of 4 done');
    expect(g!.steps[0]!.action).toEqual({ label: 'Add a site', href: '#add-site' });
    expect(lines(g).map((l) => l[1])).toEqual([
      'Its first check starts at once and takes a few minutes',
      'Ready a few minutes after you add a site',
      'The fix with the largest effect, with its steps',
      'Email is on. Add Slack, or choose which changes alert you',
    ]);
  });

  it('while the first check runs: 1 of 4', () => {
    // Site …01 added 02:31:40Z = Sat 24 Oct 22:31 EDT; its first check finished 02:34Z.
    const g = at('2026-10-25T02:32:30Z', early()).gettingStarted;
    expect(g!.note).toBe('1 of 4 done');
    expect(lines(g).slice(0, 2)).toEqual([
      ['Add a site', 'Done · example-outfitter.com, added Sat 24 Oct', true, null],
      ['Read the first result', 'Ready in a few minutes; we email you', false, null],
    ]);
  });

  it('after the first result: 2 of 4, the top fix offered; steps 3 and 4 never tick', () => {
    const v = at('2026-10-25T02:45:00Z');
    const first = bad.checks.find((c) => c.id.endsWith('01'))!;
    const fixes = fixesAsOf(bad, first);
    const top = fixes.find((f) => f.status !== 'verified_resolved')!;
    expect(v.gettingStarted!.note).toBe('2 of 4 done');
    expect(lines(v.gettingStarted)).toEqual([
      ['Add a site', 'Done · example-outfitter.com, added Sat 24 Oct', true, null],
      [
        'Read the first result',
        `Done · Two grades and ${fixes.length} fixes, the largest effect first`,
        true,
        null,
      ],
      // No link: the headline above it has "Open Fix 1".
      ['Open the first fix', `Fix 1, ranked first: ${top.title}`, false, null],
      [
        'Choose your alerts',
        'Email is on. Add Slack, or choose which changes alert you',
        false,
        'Go to Alerts',
      ],
    ]);
    expect(top.title).toBe('Let GPTBot and PerplexityBot through Cloudflare');
  });

  it('keeps the top fix’s link when the headline is about something else', () => {
    // A failed payment takes the headline, whose one action is the billing portal.
    const d = early();
    d.accounts[0]!.state = 'past_due';
    d.accounts[0]!.state_history.push({ state: 'past_due', since: '2026-10-25T02:40:00Z' });
    const v = at('2026-10-25T02:45:00Z', d);
    expect(v.headline.situation).toBe('payfail');
    expect(v.gettingStarted!.steps[2]!.action?.label).toBe('Open Fix 1');
  });

  it('leaves once a site has had a second check', () => {
    // Check …02 on example-outfitter.com finished 26 Oct 13:14Z.
    expect(at('2026-10-26T13:14:00Z').gettingStarted).not.toBeNull();
    expect(at('2026-10-26T13:15:00Z').gettingStarted).toBeNull();
  });
});

describe('The first-day headlines', () => {
  it('no site yet: the day-one card, with the plan’s limits in "What your trial includes"', () => {
    const d = structuredClone(bad);
    d.accounts[0]!.state_history[0]!.since = '2026-10-25T02:30:00Z';
    d.seats[0]!.accepted_at = '2026-10-25T02:30:00Z';
    const h = at('2026-10-25T02:31:00Z', d).headline;
    expect(h.situation).toBe('day1');
    expect(h.meta).toBe('Sat 24 Oct 2026 · Pro trial, day 1 of 14');
    expect(h.title).toBe('Add your first site.');
    expect(h.lead).toBe(
      'We check it straight away, then every week, and email you when something changes. Your trial runs until Sat 7 Nov 2026. No card.',
    );
    expect(h.actions).toEqual([{ label: 'Add a site', href: '#add-site', primary: true }]);
    // limits: sites 5, seats 2, competitors_per_site 1.
    expect(h.evidence!.rows.map((r) => [r.label, r.value])).toEqual([
      ['5 sites', 'weekly'],
      ['Every fix', 'with its steps'],
      ['Proof', 'per fix'],
      ['2 seats · 1 competitor a site', 'Slack alerts'],
    ]);
  });

  it('the first result: two grades, the fix count and the one ranked first', () => {
    // Check …01 on example-outfitter.com finished 02:34Z = Sat 24 Oct 22:34 EDT.
    const v = at('2026-10-25T02:45:00Z');
    const first = bad.checks.find((c) => c.id.endsWith('01'))!;
    const fixes = fixesAsOf(bad, first);
    const top = fixes.find((f) => f.status !== 'verified_resolved')!;
    const h = v.headline;
    expect(h.situation).toBe('done');
    expect(h.meta).toBe('Sat 24 Oct 2026 · 22:34 EDT');
    expect(h.title).toBe(
      `First check done. Technical SEO ${first.technical_seo!.grade}, AI readability ${first.ai_readability!.grade}.`,
    );
    const minutes = top.effort?.kind === 'minutes' ? `, about ${top.effort.minutes} minutes` : '';
    expect(h.lead).toBe(
      `We found ${fixes.length} fixes. The engine ranks this one first: ${top.title}${minutes}.`,
    );
    expect(h.actions.map((a) => a.label)).toEqual(['Open Fix 1']);
    expect(h.evidence!.title).toBe('example-outfitter.com');
    expect(h.evidence!.rows.map((r) => r.label)).toEqual([
      'Technical SEO',
      'AI readability',
      'Fixes found',
      'Next check',
    ]);
  });
});

describe('A fix marked done, its re-check running', () => {
  it('the "waiting" frame: Fix 2 marked done 20:02Z, check …04 running 20:02:15Z-20:04:30Z', () => {
    const h = at('2026-10-28T20:03:00Z').headline;
    expect(h.situation).toBe('waiting');
    expect(h.meta).toBe('Wed 28 Oct 2026 · 16:02 EDT');
    expect(h.title).toBe('Fix 2 is marked done. The re-check is running.');
    // Fix …002: client_rendered_template, 158 affected pages.
    expect(h.lead).toBe(
      'We are re-reading the 158 pages of this template without JavaScript, to see whether the text is there now. The result shows here and comes by email.',
    );
    expect(h.actions.map((a) => [a.label, a.primary])).toEqual([['Open Fix 2', true]]);
    expect(h.evidence).toEqual({
      title: 'Fix 2 · Server-render the product template',
      rows: [],
      steps: [
        { label: 'You marked it done', at: '16:02', state: 'done' },
        { label: 'Re-check of 158 pages', at: 'now', state: 'now' },
        { label: 'Fixed, and proven — or still open', at: null, state: 'later' },
      ],
    });
  });

  it('queued behind a check asked for before the mark, it waits its turn; that check is not the re-check', () => {
    const d = structuredClone(bad);
    const recheck = d.checks.find((c) => c.queued_at.startsWith('2026-10-28T20:02'))!;
    const fix = d.fixes.find((f) => f.site_id === recheck.site_id && f.number === 2)!;
    fix.affected_pages = 1979;
    d.checks.push({
      ...structuredClone(recheck),
      id: 'c0000000-0000-4000-8000-000000000fff',
      trigger: 'manual',
      queued_at: '2026-10-28T19:55:00Z',
      started_at: '2026-10-28T19:55:01Z',
      finished_at: '2026-10-28T20:30:00Z',
    });
    recheck.started_at = '2026-10-28T20:31:00Z';
    recheck.finished_at = '2026-10-28T20:40:00Z';
    const h = at('2026-10-28T20:03:00Z', d).headline;
    expect(h.title).toBe('Fix 2 is marked done. The re-check is waiting its turn.');
    expect(h.lead).toMatch(/^We will re-read the 1,979 pages of this template/);
    expect(h.evidence!.steps![1]).toEqual({
      label: 'Re-check of 1,979 pages',
      at: 'next',
      state: 'later',
    });
    // With no check asked for since the mark, the one that runs is not called a re-check of it.
    const alone = { ...d, checks: d.checks.filter((c) => c.id !== recheck.id) };
    expect(at('2026-10-28T20:03:00Z', alone).headline.situation).not.toBe('waiting');
  });

  it('is over once the re-check finishes', () => {
    expect(at('2026-10-28T20:05:00Z').headline.situation).not.toBe('waiting');
  });
});

describe('Seats and slots', () => {
  /** bad-site with the latest check's changes removed, so nothing outranks these. */
  const calm = () => {
    const d = structuredClone(bad);
    const latest = new Set(['06', '0c', '16', '20']);
    d.changes = d.changes.filter((c) => !latest.has(c.check_id!.slice(-2)));
    return d;
  };

  it('an invitation not yet accepted: the "seat" frame', () => {
    const d = calm();
    const owner = d.seats[0]!;
    d.seats.push({
      ...structuredClone(owner),
      id: 'e0000000-0000-4000-8000-0000000000e2',
      email: 'dev@example-outfitter.com',
      name: null,
      role: 'developer',
      invited_at: '2026-10-30T13:00:00Z',
      accepted_at: null,
    });
    const h = at('2026-10-30T13:30:00Z', d).headline;
    expect(h.situation).toBe('seat');
    expect(h.meta).toBe('Fri 30 Oct 2026 · 09:30 EDT');
    expect(h.title).toBe('You invited dev@example-outfitter.com. They have not joined yet.');
    // 13:00Z + 7 days = 6 Nov 13:00Z, 08:00 EST after the 1 Nov clock change (the design says 09:00).
    expect(h.lead).toBe(
      'The invitation link works for 7 days, until Fri 6 Nov, 08:00. If it runs out, send a new one.',
    );
    expect(h.actions).toEqual([{ label: 'Go to Seats', href: '/seats', primary: true }]);
    expect(h.evidence).toEqual({
      title: 'Seats · 2 of 2',
      rows: [
        { label: owner.email, value: 'Owner', note: 'Joined Sat 24 Oct' },
        { label: 'dev@example-outfitter.com', value: 'Invited', note: 'Sent Fri 30 Oct 09:00' },
      ],
    });
    // Once the link runs out the seat is not counted, and the headline goes.
    expect(at('2026-11-06T13:01:00Z', d).headline.situation).not.toBe('seat');
  });

  it('the last slot filled in the past day: the "sitelimit" frame', () => {
    const d = calm();
    const like = d.sites.find((s) => s.id.endsWith('04'))!;
    const added = {
      ...structuredClone(like),
      id: '50000000-0000-4000-8000-0000000000e6',
      host: 'outfitter-supply.com',
      created_at: '2026-10-30T13:18:00Z',
    };
    d.sites.push(added);
    const check = d.checks.find((c) => c.id.endsWith('20'))!;
    d.checks.push({
      ...structuredClone(check),
      id: 'c0000000-0000-4000-8000-0000000000e6',
      site_id: added.id,
      previous_check_id: null,
      trigger: 'first_audit',
      status: 'running',
      queued_at: '2026-10-30T13:18:05Z',
      started_at: '2026-10-30T13:18:10Z',
      finished_at: null,
      tested_at: null,
    });
    const h = at('2026-10-30T13:20:00Z', d).headline;
    expect(h.situation).toBe('sitelimit');
    expect(h.title).toBe('You are watching 5 of 5 sites, all Pro includes.');
    expect(h.lead).toBe(
      'You added outfitter-supply.com at 09:18, so every slot is in use. To add another, remove one from its page.',
    );
    expect(h.evidence!.title).toBe('Your 5 slots');
    expect(h.evidence!.rows.map((r) => [r.label, r.note])).toEqual([
      ['example-outfitter.com', null],
      ['nahltech.com', null],
      ['redbirdaviation.com', null],
      ['drivepei.ca', null],
      ['outfitter-supply.com', 'Added 09:18 · first check running'],
      ['staging.example-outfitter.dev', 'A staging site, checked on each deploy'],
    ]);
    // A day after the slot was filled it is not news.
    expect(at('2026-10-31T13:19:00Z', d).headline.situation).not.toBe('sitelimit');
  });
});

describe('A check that stopped early', () => {
  it('the "partial" frame, from challenged-site.json’s granitepeak.example re-check', () => {
    // Account …c9 is Agency then past_due in the fixture; here it is on Pro throughout.
    const d = structuredClone(fixture('challenged-site'));
    const acct = d.accounts.find((a) => a.id.endsWith('0c9'))!;
    acct.state = 'pro';
    acct.state_history = [{ state: 'pro', since: '2026-06-02T15:00:00Z' }];
    // Check …0ca (fix_recheck) finished 28 Oct 19:13Z = 15:13 EDT: 140 found, 96 read, 90 graded,
    // site_stopped, three crawlers edge_blocks_automation, Technical SEO C+ 66.
    const v = proDashboardView(d, { accountId: acct.id, now: '2026-10-28T19:20:00Z' });
    const h = v.headline;
    expect(h.situation).toBe('partial');
    expect(h.meta).toBe('Wed 28 Oct 2026 · 15:13 EDT · re-check');
    expect(h.title).toBe('We could read 96 of the 140 pages on granitepeak.example.');
    expect(h.lead).toBe(
      'Its edge challenges automated requests, so the check stopped early. Technical SEO C+ 66 is from the 90 pages we could grade.',
    );
    expect(h.actions.map((a) => a.label)).toEqual(['Open Fix 1']);
    expect(h.evidence!.rows.map((r) => [r.label, r.value])).toEqual([
      ['Pages found', '140'],
      ['Pages read', '96'],
      ['Pages graded', '90'],
    ]);
  });
});

describe('The partial headline’s page counts', () => {
  it('groups the thousands', () => {
    const { readOf, gradedFrom } = PRO_DASHBOARD_COPY.headline;
    expect(readOf(2000, 12901, 'granitepeak.example')).toBe(
      'We could read 2,000 of the 12,901 pages on granitepeak.example.',
    );
    expect(gradedFrom('Technical SEO', 'C+ 66', 1890)).toBe(
      'Technical SEO C+ 66 is from the 1,890 pages we could grade.',
    );
  });
});

describe('The first check, running', () => {
  const early = () => {
    const d = structuredClone(bad);
    d.accounts[0]!.state_history[0]!.since = '2026-10-25T02:30:00Z';
    d.seats[0]!.accepted_at = '2026-10-25T02:30:00Z';
    return d;
  };

  it('the "running" frame: check …01 started 02:31:49Z and finishes 02:34Z', () => {
    const h = at('2026-10-25T02:33:00Z', early()).headline;
    expect(h.situation).toBe('running');
    expect(h.meta).toBe('Sat 24 Oct 2026 · 22:31 EDT');
    expect(h.title).toBe('The first check of example-outfitter.com is running.');
    expect(h.actions).toEqual([
      {
        label: 'Watch the check',
        href: '/audit/c0000000-0000-4000-8000-000000000001',
        primary: true,
      },
    ]);
    // No progress recorded on the fixture's check: reading pages is where it is.
    expect(h.evidence!.steps).toEqual([
      { label: 'Site added', at: '22:31', state: 'done' },
      { label: 'Reading pages', at: 'now', state: 'now' },
      { label: 'Testing the crawlers', at: null, state: 'later' },
      { label: 'Grading', at: null, state: 'later' },
    ]);
  });

  it('once it finishes, the first result replaces it', () => {
    expect(at('2026-10-25T02:35:00Z', early()).headline.situation).toBe('done');
  });
});

describe('A re-check waiting its turn', () => {
  /** challenged-site.json with account …c9 on Pro throughout. */
  const onPro = () => {
    const d = structuredClone(fixture('challenged-site'));
    const acct = d.accounts.find((a) => a.id.endsWith('0c9'))!;
    acct.state = 'pro';
    acct.state_history = [{ state: 'pro', since: '2026-06-02T15:00:00Z' }];
    return { d, id: acct.id };
  };
  // Check …0cc: fix_recheck of granitepeak.example, queued 30 Oct 17:56Z (13:56 EDT, Indiana),
  // deferred until 2 Nov 14:00Z (09:00 EST, after the clock change).
  const NOW = '2026-10-30T18:00:00Z';

  it('the "deferred" frame names when it runs, and no limit it has not reached', () => {
    const { d, id } = onPro();
    const h = proDashboardView(d, { accountId: id, now: NOW }).headline;
    expect(h.situation).toBe('deferred');
    expect(h.meta).toBe('Fri 30 Oct 2026 · 13:56 EDT');
    expect(h.title).toBe('Your re-check of granitepeak.example is waiting its turn.');
    expect(h.lead).toBe(
      'It starts on its own on Mon 2 Nov, 09:00 EST. You do not need to ask again.',
    );
    expect(h.actions.map((a) => a.label)).toEqual(['Open the site']);
    expect(h.evidence!.rows.slice(0, 2)).toEqual([
      { label: 'In the last 24 hours', value: '1 of 10', note: 'Pro allows 10 a site a day' },
      {
        label: 'This one',
        value: 'Queued',
        note: 'Asked for at 13:56; it runs without another click',
      },
    ]);
  });

  it('at ten re-checks in a day it says the plan’s limit is reached', () => {
    const { d, id } = onPro();
    const base = d.checks.find((c) => c.id.endsWith('0cc'))!;
    for (let i = 0; i < 9; i++) {
      d.checks.push({
        ...structuredClone(base),
        id: `c0000000-0000-4000-8000-0000000001${String(i).padStart(2, '0')}`,
        trigger: 'manual',
        status: 'finished',
        deferred_until: null,
        queued_at: `2026-10-30T0${i}:00:00Z`,
        started_at: `2026-10-30T0${i}:00:05Z`,
        finished_at: `2026-10-30T0${i}:05:00Z`,
      });
    }
    const h = proDashboardView(d, { accountId: id, now: NOW }).headline;
    expect(h.situation).toBe('deferred');
    expect(h.lead).toBe(
      'You have asked for 10 re-checks of this site in the last 24 hours, the most your plan allows. It starts on its own on Mon 2 Nov, 09:00 EST. You do not need to ask again.',
    );
    expect(h.evidence!.rows[0]!.value).toBe('10 of 10');
  });
});

describe('A postponed check nobody asked for', () => {
  const NOW = '2026-10-30T18:00:00Z';
  const scheduled = (also?: 'running' | 'queued') => {
    const d = structuredClone(fixture('challenged-site'));
    const acct = d.accounts.find((a) => a.id.endsWith('0c9'))!;
    acct.state = 'pro';
    acct.state_history = [{ state: 'pro', since: '2026-06-02T15:00:00Z' }];
    const check = d.checks.find((c) => c.id.endsWith('0cc'))!;
    check.trigger = 'scheduled';
    if (also)
      d.checks.push({
        ...structuredClone(check),
        id: 'c0000000-0000-4000-8000-000000000fff',
        trigger: 'manual',
        status: also,
        deferred_until: null,
        queued_at: '2026-10-30T17:58:00Z',
        started_at: also === 'running' ? '2026-10-30T17:58:05Z' : null,
      });
    return proDashboardView(d, { accountId: acct.id, now: NOW }).headline;
  };

  it('the scheduled check is called that, never a re-check the reader asked for', () => {
    const h = scheduled();
    expect(h.situation).toBe('deferred');
    expect(h.title).toBe('The weekly check of granitepeak.example is postponed.');
    expect(h.lead).toBe(
      'It runs on its own on Mon 2 Nov, 09:00 EST. You do not need to do anything.',
    );
    expect(h.evidence!.title).toBe('Where it is');
    expect(h.evidence!.rows.slice(0, 3)).toEqual([
      { label: 'Queued', value: '13:56 EDT', note: null },
      { label: 'Now', value: 'postponed', note: null },
      { label: 'Runs on its own', value: 'Mon 2 Nov, 09:00 EST', note: null },
    ]);
    expect(JSON.stringify(h)).not.toMatch(/re-check|asked|limit/i);
  });

  it.each(['running', 'queued'] as const)(
    'while another check of the site is %s the card is not about the postponed one',
    (also) => {
      expect(scheduled(also).situation).not.toBe('deferred');
    },
  );
});

describe('No AI readability letter', () => {
  it('the "aiwithheld" frame, from granitepeak.example’s re-check read in full', () => {
    const d = structuredClone(fixture('challenged-site'));
    const acct = d.accounts.find((a) => a.id.endsWith('0c9'))!;
    acct.state = 'pro';
    acct.state_history = [{ state: 'pro', since: '2026-06-02T15:00:00Z' }];
    // Read every page, so "partial" does not take the card; the crawlers are as recorded.
    const c = d.checks.find((x) => x.id.endsWith('0ca'))!;
    c.coverage!.pages_crawled = c.coverage!.pages_discovered;
    const h = proDashboardView(d, { accountId: acct.id, now: '2026-10-28T19:20:00Z' }).headline;
    expect(h.situation).toBe('aiwithheld');
    expect(h.title).toBe('No AI readability letter for granitepeak.example this time.');
    expect(h.lead).toBe(
      'The site’s edge blocks all automation, so only one of the four scored crawlers could be measured. Access is somewhere between 0 and 30 of 40. Technical SEO is C+ 66.',
    );
    expect(h.actions.map((a) => a.label)).toEqual(['Open Fix 1']);
    expect(h.evidence).toEqual({
      title: 'AI crawlers we score · 4',
      rows: [
        { label: 'OAI-SearchBot', value: 'meets an edge that blocks all automation', note: null },
        { label: 'ChatGPT-User', value: 'is sent to another host', note: null },
        { label: 'PerplexityBot', value: 'meets an edge that blocks all automation', note: null },
        {
          label: 'Claude-SearchBot',
          value: 'meets an edge that blocks all automation',
          note: null,
        },
      ],
    });
    // With a grade to estimate there is a letter to show, so the card is not this one (issue #594).
    const shown = structuredClone(d);
    const estimated = shown.checks.find((x) => x.id === c.id)!;
    Object.assign(estimated, estimateRecord(PARTS.ANGULAR));
    expect(
      proDashboardView(shown, { accountId: acct.id, now: '2026-10-28T19:20:00Z' }).headline
        .situation,
    ).not.toBe('aiwithheld');
    // A week later it is not this week's news.
    expect(
      proDashboardView(d, { accountId: acct.id, now: '2026-11-04T19:14:00Z' }).headline.situation,
    ).not.toBe('aiwithheld');
  });
});

describe('Schedule lines', () => {
  it('names the weekday in the singular for a monthly check, the plural for a weekly one', () => {
    expect(PRO_DASHBOARD_COPY.sites.monthly(1, '06:52 EST')).toBe(
      'Monthly, first Monday around 06:52 EST',
    );
    expect(PRO_DASHBOARD_COPY.sites.monthly(7, '18:00 EST')).toBe(
      'Monthly, first Sunday around 18:00 EST',
    );
    expect(PRO_DASHBOARD_COPY.sites.weekly(5, '06:00 EST')).toBe(
      'Weekly, Fridays around 06:00 EST',
    );
  });

  it('the schedule and the next check say one time: the scheduler’s, where a live page has it', () => {
    const d = fixture('bad-site');
    const site = d.sites.find((s) => s.host === 'example-outfitter.com')!;
    const next = new Map([[site.id, '2026-11-06T11:52:00.000Z']]);
    const row = proDashboardView(
      d,
      { accountId: site.account_id!, now: d.as_of },
      next,
    ).sites.rows.find((r) => r.host === site.host)!;
    expect([row.schedule, row.next]).toEqual([
      'Weekly, Fridays around 06:52 EST',
      'Fri 6 Nov around 06:52 EST',
    ]);
  });
});
