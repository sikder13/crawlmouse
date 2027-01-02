/** The site page's view model against values worked out by hand from the fixtures. */
import { describe, expect, it } from 'vitest';
import { fixture } from '../fixtures';
import { parseReportRequest } from '../reports/generate-request';
import { siteUrl } from '../../site-url';
import { dayDateTime } from '../format';
import { SITE_COPY } from '../copy/site';
import { estimateRecord, PARTS } from './ai-estimate-records';
import { axisLabels, move } from './checks';
import type { Viewer } from './account';
import { siteView } from './site';
import { underWayHead, underWayWords } from './under-way';

const BAD_ACCOUNT = 'a0000000-0000-4000-8000-000000000001';
const OUTFITTER = '50000000-0000-4000-8000-000000000001';
const C9 = 'a0000000-0000-4000-8000-0000000000c9';
const GRANITEPEAK = '50000000-0000-4000-8000-0000000000c9';
const bad = fixture('bad-site');

describe('a score’s move', () => {
  it('is given to the two decimals a score has, with the locked minus sign, and says no change', () => {
    expect([move(80, 79), move(22, 25), move(79, 79)]).toEqual(['−1', '+3', 'no change']);
    // The engine's scores have decimals: their difference as a float is not a number to print.
    expect(82.24 - 81.77).not.toBe(0.47);
    expect(move(81.77, 82.24)).toBe('+0.47');
    expect(move(82.24, 81.77)).toBe('−0.47');
    expect(move(70.1, 70.1 + 0.001)).toBe('no change');
  });
});

describe('Site page, a partial latest check (QA dashboard walk D-07)', () => {
  it('says "partial check" beside the pages crawled, in the header and the page-cap row', () => {
    const copy = structuredClone(bad);
    copy.checks.find((c) => c.id === 'c0000000-0000-4000-8000-000000000006')!.status = 'partial';
    const p = siteView(copy, { accountId: BAD_ACCOUNT, now: bad.as_of }, OUTFITTER);
    expect(p.header.line).toContain(' · 214 pages, partial check · ');
    expect(p.settings.rows.find((r) => r.label === 'Page cap')!.value).toBe(
      '2,000 on Pro · 214 crawled, partial check',
    );
    // A finished check says neither.
    const f = siteView(bad, { accountId: BAD_ACCOUNT, now: bad.as_of }, OUTFITTER);
    expect(f.settings.rows.find((r) => r.label === 'Page cap')!.value).toBe(
      '2,000 on Pro · 214 crawled',
    );
  });
});

describe('Site page, example-outfitter.com at as_of', () => {
  const v = siteView(bad, { accountId: BAD_ACCOUNT, now: bad.as_of }, OUTFITTER);

  it('counts sixteen fixes: thirteen from the first audit and three first seen at Friday’s check', () => {
    expect(v.header.host).toBe('example-outfitter.com');
    expect(v.header.line).toBe(
      "Fri 30 Oct · last check today 06:02 EDT · next Fri 6 Nov around 06:00 EST · 214 pages · 16 fixes: the 13 from the audit plus 3 new at Friday's check",
    );
  });

  it('opens the newest crawler fix as its one orange action', () => {
    // Fix 0 (Claude-SearchBot, +19 AI) is the highest-ranked of the three new fixes.
    expect(v.header.actions.filter((a) => a.primary).map((a) => a.label)).toEqual([
      'Open the Claude-SearchBot packet · +19 AI',
    ]);
  });

  it('opens the latest audit at its overview, on the client, not at the address that redirects', () => {
    expect(v.header.actions[0]).toMatchObject({
      label: 'Open the latest audit',
      method: 'get',
      href: '/audit/c0000000-0000-4000-8000-000000000006/overview',
      client: true,
    });
  });

  it('gives both grades, their move since Thursday and their parts', () => {
    expect(v.grades.title).toBe('Grades, six checks');
    expect(v.grades.sub).toBe(
      '24 Oct the first audit, 26–29 Oct run by you, weekly from Fri 30 Oct around 06:00 EDT',
    );
    const [seo, ai] = v.grades.cards;
    expect(seo).toMatchObject({ letter: 'B', score: 79, move: '−1 since Thu' });
    expect(seo!.parts).toBe('Structure 74 · Orphans 7 · Depth 2.4');
    expect(ai).toMatchObject({ letter: 'F', score: 22, move: '−19 since Thu' });
    // blocked: Claude-SearchBot and ClaudeBot by robots.txt, GPTBot by a rule = 3 of the 6 AI crawlers.
    expect(ai!.parts).toBe('Crawlers blocked 3 of 6 · Text without JS 31% · Quotable 58');
  });

  // CTO note 079: a check graded under another grade_version (the AI-letter switch-on, 2.0.0 to
  // 2.3.0) is a new baseline, not a move: the diff writes no delta between them, so the cards draw
  // none either, for both letters.
  describe('across a grading change', () => {
    const siteChecks = (d: typeof bad) =>
      d.checks
        .filter((c) => c.site_id === OUTFITTER && c.finished_at !== null)
        .sort((a, b) => a.finished_at!.localeCompare(b.finished_at!));
    const cardsWith = (versions: { latest?: string; earlier?: string }) => {
      const d = structuredClone(bad);
      const checks = siteChecks(d);
      for (const c of checks.slice(0, -1)) if (versions.earlier) c.grade_version = versions.earlier;
      if (versions.latest) checks.at(-1)!.grade_version = versions.latest;
      return siteView(d, { accountId: BAD_ACCOUNT, now: bad.as_of }, OUTFITTER).grades.cards;
    };

    it.each([
      ['the latest check is graded differently', { latest: '2.3.0' }],
      ['the earlier checks are graded differently', { earlier: '2.1.0' }],
    ])('draws no move for either letter when %s', (_, versions) => {
      const [seo, ai] = cardsWith(versions);
      expect(seo!.move).toBeNull();
      expect(ai!.move).toBeNull();
      // The letters and scores are still the check's own.
      expect(seo).toMatchObject({ letter: 'B', score: 79 });
      expect(ai).toMatchObject({ letter: 'F', score: 22 });
    });

    it('draws the move when both checks are graded the same, at any version', () => {
      for (const v of ['2.0.0', '2.3.0']) {
        const [seo, ai] = cardsWith({ latest: v, earlier: v });
        expect(seo!.move, v).toBe('−1 since Thu');
        expect(ai!.move, v).toBe('−19 since Thu');
      }
    });
  });

  it('lays the eight crawlers out by check, with the cause now', () => {
    expect(v.crawlers.columns).toEqual([
      '24 Oct',
      '26 Oct',
      '27 Oct',
      '28 Oct',
      '29 Oct',
      '30 Oct',
    ]);
    expect(v.crawlers.rows.map((r) => r.ua)).toEqual([
      'Googlebot',
      'Bingbot',
      'OAI-SearchBot',
      'ChatGPT-User',
      'PerplexityBot',
      'Claude-SearchBot',
      'GPTBot',
      'ClaudeBot',
    ]);
    const by = (ua: string) => v.crawlers.rows.find((r) => r.ua === ua)!;
    expect(by('Googlebot').cause).toBe('allowed by robots.txt; verified bot, not fetched');
    expect(by('GPTBot').cause).toBe('Cloudflare firewall rule (error 1020)');
    expect(by('OAI-SearchBot').cause).toBe('client-rendered template, 31%');
    expect(by('ClaudeBot').cause).toBe('robots.txt changed Thu 19:40 EDT: ClaudeBot disallowed');
    expect(by('ClaudeBot').changedNow).toBe(true);
    expect(by('GPTBot').changedNow).toBe(false);
  });

  it('names each crawler’s group and the pages the latest check tested as it (v2-site.html)', () => {
    // pages_measured in Friday's result: robots.txt readings cover all 214 pages, fetched tests the
    // 50 sampled; the two training crawlers are not scored.
    expect(v.crawlers.rows.map((r) => [r.ua, r.groupLabel, r.pagesTested])).toEqual([
      ['Googlebot', 'Search engine', '214'],
      ['Bingbot', 'Search engine', '214'],
      ['OAI-SearchBot', 'AI search, scored', '50'],
      ['ChatGPT-User', 'AI search, scored', '50'],
      ['PerplexityBot', 'AI search, scored', '50'],
      ['Claude-SearchBot', 'AI search, scored', '214'],
      ['GPTBot', 'AI training, not scored', '50'],
      ['ClaudeBot', 'AI training, not scored', '214'],
    ]);
  });

  it('lists the fixes in impact order, marks the new ones, and groups the rest; on Pro none is locked', () => {
    expect(v.fixes.title).toBe('Fixes · 16, counting the 3 new');
    expect(v.fixes.rows.map((r) => [r.number, r.isNew, r.pro, r.effect])).toEqual([
      [1, false, false, '+24 AI'],
      [2, false, false, '+22 AI'],
      [0, true, false, '+19 AI'],
      [3, false, false, '+4 SEO'],
      [5, false, false, '+2 SEO'],
    ]);
    expect(v.fixes.rows[2]!.diff).toBe(
      'robots.txt, Thu 19:40 EDT · + User-agent: ClaudeBot · + User-agent: Claude-SearchBot · + Disallow: / · three lines to delete, then mark done',
    );
    expect(v.fixes.rows[1]!.note).toBe(
      'marked done Wed; the re-check that day did not agree, so it stays open',
    );
    expect(v.fixes.rest).toMatchObject({ numbers: '6–16', count: 11 });
    expect(v.fixes.rest!.title).toBe('Eleven more: 6 in Structure and 5 in Content');
  });

  it('shows the staging site’s deploy hook to the roles that run sites, and only when signed', () => {
    const url = 'https://crawlmouse.com/api/hooks/deploy/x.y';
    const viewer: Viewer = { accountId: BAD_ACCOUNT, now: bad.as_of };
    const rows = (d: typeof bad, at: Viewer = viewer, hook: string | null = url) =>
      siteView(d, at, OUTFITTER, undefined, { deployHookUrl: hook }).settings.rows;
    const hook = (r: ReturnType<typeof rows>) => r.find((x) => x.label === 'Deploy hook');
    expect(hook(rows(bad))).toMatchObject({
      value: `POST ${url} after each staging deploy · deploys in the same 10-minute window share one check`,
      mono: true,
      secret: {
        address: url,
        masked: 'https://crawlmouse.com/api/hooks/deploy/x.••••••••',
        copy: true,
      },
    });
    expect(hook(rows(bad, viewer, null))).toBeUndefined();
    const owner = bad.seats.find((x) => x.role === 'owner')!;
    const seat = {
      ...owner,
      id: '50000000-0000-4000-8000-0000000000d1',
      role: 'developer' as const,
    };
    const withDev = { ...bad, seats: [...bad.seats, seat] };
    expect(hook(rows(withDev, { ...viewer, seatId: seat.id }))).toBeUndefined();
  });

  it('says how to call the hook from Vercel, Netlify or anything else, only beside the hook (note 030)', () => {
    const url = 'https://crawlmouse.com/api/hooks/deploy/x.y';
    const viewer: Viewer = { accountId: BAD_ACCOUNT, now: bad.as_of };
    const rows = (hook: string | null = url) =>
      siteView(bad, viewer, OUTFITTER, undefined, { deployHookUrl: hook }).settings.rows;
    const labels = rows().map((r) => r.label);
    const at = labels.indexOf('Deploy hook');
    expect(labels.slice(at, at + 4)).toEqual([
      'Deploy hook',
      'From Vercel',
      'From Netlify',
      'From anything else',
    ]);
    const row = (label: string) => rows().find((r) => r.label === label)!;
    // The providers' own labels, read on their pages on 2 Dec; Vercel's webhooks are a Pro feature.
    expect(row('From Vercel')).toMatchObject({
      value:
        'Needs Vercel Pro or Enterprise. Team Settings › Webhooks: the event Deployment Succeeded, your staging project, and this address as the endpoint.',
      mono: false,
      action: null,
    });
    expect(row('From Netlify')).toMatchObject({
      value:
        'Project configuration › Notifications › Deploy notifications › HTTP Post Request: the event Deploy succeeded, and this address as the URL.',
      mono: false,
      action: null,
    });
    // The way that works everywhere carries the address, so it is a credential like the hook's row.
    expect(row('From anything else')).toMatchObject({
      value: `curl -X POST '${url}' as the last step of your staging deploy. Each call checks the staging address above, not a preview’s own address.`,
      mono: true,
      secret: { address: url, masked: 'https://crawlmouse.com/api/hooks/deploy/x.••••••••' },
    });
    // Nothing is claimed that the providers' pages do not say: no plan for Netlify, no branch filter.
    const text = rows()
      .map((r) => r.value)
      .join(' ');
    expect(text).not.toMatch(/free|branch|every plan|all plans/i);
    // With no signed address there is nothing to call.
    expect(rows(null).some((r) => r.label.startsWith('From '))).toBe(false);
  });

  it('shows the site’s settings and the alert rules that fired at its checks', () => {
    expect(v.settings.rows.map((r) => [r.label, r.value])).toEqual([
      ['Schedule', 'weekly, Fri around 06:00 EST'],
      ['Page cap', '2,000 on Pro · 214 crawled'],
      ['Competitor', 'summitgear.co'],
      ['Staging', 'staging.example-outfitter.dev · on each deploy'],
      ['Public link', 'crawlmouse.com/r/example-outfitter-25oct'],
      ['Remove this site', 'Its history is deleted 7 days after you remove it'],
    ]);
    expect(v.alerts.rows.map((r) => [r.on, r.fired])).toEqual([
      [true, 'fired Fri 06:03 EDT'],
      [true, null],
      [true, 'fired Fri 06:03 EDT'],
      [true, null],
      [true, null],
      [false, null],
    ]);
    expect(v.alerts.foot).toBe(
      'Sent to you@company.com and #seo in Slack, once per check, only when something fires.',
    );
  });
});

describe('Site page: the depth part (CC-39 F5)', () => {
  it('gives the average click depth to one decimal, as the engine stores a float', () => {
    const d = structuredClone(bad);
    for (const c of d.checks) {
      if (c.site_id === OUTFITTER && c.structure) c.structure.avg_click_depth = 1.6851851851851851;
    }
    const [seo] = siteView(d, { accountId: BAD_ACCOUNT, now: d.as_of }, OUTFITTER).grades.cards;
    expect(seo!.parts).toBe('Structure 74 · Orphans 7 · Depth 1.7');
  });
});

describe('Site: a rule the site overrides (CC-28 D8)', () => {
  it('shows the site’s own row of a kind in place of the account’s, once, and switches that one', () => {
    const d = structuredClone(bad);
    const anyChange = d.alert_rules.find((r) => r.site_id === null && r.kind === 'any_change')!;
    const override = {
      ...anyChange,
      id: 'a1e40000-0000-4000-8000-000000000001',
      site_id: OUTFITTER,
      enabled: true,
    };
    d.alert_rules.push(override);
    const v = siteView(d, { accountId: BAD_ACCOUNT, now: bad.as_of }, OUTFITTER);
    expect(v.alerts.rows).toHaveLength(6);
    const row = v.alerts.rows.at(-1)!;
    expect([row.key, row.on]).toEqual([override.id, true]);
    expect(row.toggle.href).toBe(`/api/sites/${OUTFITTER}/alert-rules`);
    expect(row.toggle.fields).toEqual({ _method: 'PUT', rule: 'any_change', enabled: 'false' });
  });
});

describe('Site, withheld: granitepeak.example as Northwind Digital', () => {
  const c = fixture('challenged-site');
  const v = siteView(c, { accountId: C9, now: c.as_of }, GRANITEPEAK);

  it('withholds the AI grade and says why, and keeps the Technical SEO grade', () => {
    const [seo, ai] = v.grades.cards;
    expect(seo).toMatchObject({ letter: 'C+', score: 66 });
    expect(ai!.letter).toBeNull();
    expect(ai!.withheld).toMatch(/scored crawlers could be measured/);
  });

  it('shows the estimate, tagged and without a move, when the parts give one (issue #594)', () => {
    const d = structuredClone(c);
    const r = estimateRecord(PARTS.ANGULAR);
    for (const x of d.checks.filter((k) => k.ai_readability?.withheld)) {
      x.ai_readability = r.ai_readability;
      x.without_js = r.without_js;
    }
    const e = siteView(d, { accountId: C9, now: c.as_of }, GRANITEPEAK);
    expect(e.grades.cards[1]).toMatchObject({ letter: 'B+', score: 83.99, withheld: null });
    expect(e.grades.cards[1]!.estimate).toMatchObject({ tagged: true });
    expect(e.grades.cards[1]!.estimate!.line).toMatch(/^Between B- and A-\. Measured on 23 of 480/);
    expect(e.grades.cards[1]!.move).toEqual(v.grades.cards[1]!.move);
  });

  it('draws only the checks that have a result, and names the ones that did not', () => {
    expect(v.crawlers.columns).toHaveLength(2);
    expect(v.header.line).toContain('latest check failed');
  });

  it('says in plain words that a deferred check is postponed and runs by itself (#653)', () => {
    expect(v.header.line).toContain(
      'latest check failed · check postponed until Mon 2 Nov, 09:00 EST · next ',
    );
    expect(v.header.line).not.toContain('deferred');
  });
});

describe('the site’s checks under way: one head for each combination', () => {
  const NOW = bad.as_of;
  const at = (ms: number) => new Date(Date.parse(NOW) + ms).toISOString();
  const MIN = 60_000;
  type Under = Pick<(typeof bad.checks)[number], 'trigger' | 'status'>;
  /** example-outfitter.com with these checks under way, each asked for ten minutes after the last. */
  const head = (...under: Under[]) => {
    const d = structuredClone(bad);
    const row = d.checks.find((c) => c.site_id === OUTFITTER)!;
    under.forEach((c, i) =>
      d.checks.push({
        ...structuredClone(row),
        ...c,
        id: `c0000000-0000-4000-8000-00000000f00${i}`,
        queued_at: at((i - 6) * 10 * MIN),
        started_at: c.status === 'queued' ? null : at((i - 6) * 10 * MIN),
        finished_at: null,
        deferred_until: c.status === 'deferred' ? at(25 * MIN) : null,
      }),
    );
    const { title, line, facts, live } = siteView(
      d,
      { accountId: BAD_ACCOUNT, now: NOW },
      OUTFITTER,
    ).header;
    return { title, line, live, facts: facts.rows.map((r) => [r.label, r.value]) };
  };
  const SCHEDULED = { trigger: 'scheduled', status: 'deferred' } as const;
  const MANUAL = { trigger: 'manual', status: 'running' } as const;
  // as_of is Fri 30 Oct 2026, 15:00Z.
  const UNTIL = dayDateTime(at(25 * MIN), 'America/Indiana/Indianapolis');

  it('a postponed scheduled check alone: postponed, until when, and nothing runs', () => {
    const h = head(SCHEDULED);
    expect(h.title).toBe(`The weekly check of example-outfitter.com is postponed until ${UNTIL}.`);
    expect(h.line).toContain(` · check postponed until ${UNTIL} · `);
    expect(h.facts.slice(0, 3)).toEqual([
      ['Queued', expect.any(String)],
      ['Now', 'postponed'],
      ['Runs on its own', UNTIL],
    ]);
    expect(`${h.title} ${h.line}`).not.toMatch(/running|waiting/);
  });

  it('a re-check running alone', () => {
    const h = head(MANUAL);
    expect(h.title).toMatch(/^Re-checking example-outfitter\.com\. The last check took about /);
    expect(h.line).toContain(' · check running · ');
    expect(h.facts.slice(0, 2)).toEqual([
      ['Asked for', expect.any(String)],
      ['Now', 'running'],
    ]);
    expect(h.line).not.toContain('postponed');
  });

  it('both: the head is the one that runs, and the line names each by its kind', () => {
    const h = head(SCHEDULED, MANUAL);
    expect(h.title).toMatch(/^Re-checking example-outfitter\.com\./);
    expect(h.live?.checkId).toMatch(/f001$/);
    expect(h.line).toContain(` · re-check running · weekly check postponed until ${UNTIL} · `);
    expect(h.facts[1]).toEqual(['Now', 'running']);
  });

  it('the kind is the check’s own, whatever the schedule says: changed to monthly while a re-check runs', () => {
    const h = head(SCHEDULED, MANUAL, { trigger: 'fix_recheck', status: 'queued' });
    const monthly = underWayHead(
      { ...h.live!, cadence: 'monthly' },
      { status: 'running', until: null },
    );
    expect(monthly.title).toBe(h.title);
    expect(monthly.title).toMatch(/^Re-checking example-outfitter\.com\./);
    // Three at once: each is named once, by its kind, the one that runs first.
    expect(h.line).toContain(
      ` · re-check running · re-check after a fix queued · weekly check postponed until ${UNTIL} · `,
    );
  });

  it('a queued scheduled check is not said to run', () => {
    const h = head({ trigger: 'scheduled', status: 'queued' });
    expect(h.title).toMatch(/^The weekly check of example-outfitter\.com is waiting its turn\./);
    expect(h.line).toContain(' · check queued · ');
  });

  it.each([
    ['manual', 'The re-check of example-outfitter.com is postponed until '],
    ['deploy', 'The check of example-outfitter.com after a deploy is postponed until '],
    ['fix_recheck', 'The re-check of example-outfitter.com after '],
  ] as const)('a postponed %s check is named by its own kind', (trigger, starts) => {
    const { title } = head({ trigger, status: 'deferred' });
    expect(title.startsWith(starts)).toBe(true);
    expect(title.endsWith(` postponed until ${UNTIL}.`)).toBe(true);
  });

  it('a list’s row, which has no room for a time, calls the second one another', () => {
    const words = (...s: ('queued' | 'running' | 'deferred')[]) =>
      underWayWords(s.map((status) => ({ status })));
    expect(words('deferred')).toEqual(['check postponed, runs on its own later']);
    expect(words('deferred', 'running')).toEqual([
      'check running',
      'another check postponed, runs on its own later',
    ]);
  });
});

describe('the history axis across a change of month', () => {
  it('gives every label its day and month, in one form (D-25)', () => {
    const at = (ts: string) => ({ finished_at: ts }) as Parameters<typeof axisLabels>[0][number];
    const checks = ['2026-10-30T15:00:00Z', '2026-10-31T15:00:00Z', '2026-11-01T15:00:00Z'].map(at);
    // Fri 30 Oct, Sat 31 Oct, Sun 1 Nov in Indiana.
    expect(axisLabels(checks, 'America/Indiana/Indianapolis')).toEqual([
      '30 Oct',
      '31 Oct',
      '1 Nov',
    ]);
  });
});

describe('the Grades card’s two buttons (F-107)', () => {
  const paid = () => {
    const d = fixture('bad-site');
    const viewer = { accountId: 'a0000000-0000-4000-8000-000000000001', now: d.as_of };
    return siteView(d, viewer, '50000000-0000-4000-8000-000000000001');
  };
  const button = (label: string) => paid().grades.actions.find((a) => a.label === label)!;

  it('Export posts a request the reports route accepts, for a file it can make', () => {
    const a = button('Export');
    expect(a.method).toBe('post');
    expect(a.route).toBe('/api/reports');
    const request = parseReportRequest(a.fields);
    expect(request).toMatchObject({ kind: 'raw_export', format: 'csv' });
  });

  it('Compare opens the Reports page for this site, where the two checks are compared', () => {
    const a = button('Compare any two checks');
    expect(a.method).toBe('get');
    expect(a.href).toBe('/reports?site=50000000-0000-4000-8000-000000000001');
    expect(a.fields).toEqual({});
  });
});

describe('the site’s public link (F-123)', () => {
  const noLinks = { ...bad, reports: bad.reports.filter((r) => r.kind !== 'public_link') };
  const owner = bad.seats.find((x) => x.account_id === BAD_ACCOUNT && x.role === 'owner')!;
  const asRole = (d: typeof bad, role: 'owner' | 'account_manager' | 'developer') => ({
    ...d,
    seats: d.seats.map((x) => (x.id === owner.id ? { ...x, role } : x)),
  });
  const row = (d: typeof bad, seatId?: string) =>
    siteView(
      d,
      { accountId: BAD_ACCOUNT, now: bad.as_of, ...(seatId ? { seatId } : {}) },
      OUTFITTER,
    ).settings.rows.find((r) => r.label === 'Public link');
  const latest = siteView(bad, { accountId: BAD_ACCOUNT, now: bad.as_of }, OUTFITTER);
  const latestCheck = bad.checks
    .filter((c) => c.site_id === OUTFITTER && c.finished_at !== null)
    .sort((x, y) => Date.parse(y.finished_at!) - Date.parse(x.finished_at!))[0]!;

  it('with none, the owner is offered one for the latest check, and told what it does', () => {
    const r = row(noLinks)!;
    expect(r.value).toContain('anyone who has it');
    expect(r.value).toContain('unlisted');
    expect(r.value).toContain('told not to index it');
    expect(r.action).toBeNull();
    expect(r.publicLink).toEqual({ url: null, mintCheckId: latestCheck.id });
  });

  it('a developer, who may not publish, has no row when there is no link', () => {
    expect(row(asRole(noLinks, 'developer'), owner.id)).toBeUndefined();
  });

  it('a developer sees a link that exists and is offered no new one', () => {
    const r = row(asRole(bad, 'developer'), owner.id)!;
    expect(r.publicLink?.url).toBe(siteUrl('/r/example-outfitter-25oct'));
    expect(r.publicLink?.mintCheckId).toBeNull();
  });

  it('a link of an earlier check is shown, with a new one offered for the latest', () => {
    expect(latest.settings.rows.find((r) => r.label === 'Public link')!.publicLink).toEqual({
      url: siteUrl('/r/example-outfitter-25oct'),
      mintCheckId: latestCheck.id,
    });
  });

  it('hands the settings the account’s zone, for the link’s expiry (issue #770)', () => {
    expect(latest.settings.timeZone).toBe('America/Indiana/Indianapolis');
    const tokyo = structuredClone(bad);
    tokyo.accounts.find((a) => a.id === BAD_ACCOUNT)!.timezone = 'Asia/Tokyo';
    expect(
      siteView(tokyo, { accountId: BAD_ACCOUNT, now: bad.as_of }, OUTFITTER).settings.timeZone,
    ).toBe('Asia/Tokyo');
  });

  it('a link of the latest check offers no second one, and the newest link is the one shown', () => {
    const old = bad.reports.find((r) => r.kind === 'public_link')!;
    const newest = {
      ...old,
      id: '60000000-0000-4000-8000-0000000000f1',
      public_slug: 'newest-link',
      created_at: latestCheck.finished_at!,
      covers_check_ids: [latestCheck.id],
    };
    const r = row({ ...bad, reports: [...bad.reports, newest] })!;
    expect(r.publicLink).toEqual({
      url: siteUrl('/r/newest-link'),
      mintCheckId: null,
    });
  });

  it('after a link is withdrawn, an owner is told so and offered no new one', () => {
    const r = siteView(noLinks, { accountId: BAD_ACCOUNT, now: bad.as_of }, OUTFITTER, undefined, {
      link: { gate: 'withdrawn', hiddenCheckIds: [] },
    }).settings.rows.find((x) => x.label === 'Public link')!;
    expect(r.value).toBe(SITE_COPY.publicLink.withdrawn);
    expect(r.publicLink).toEqual({ url: null, mintCheckId: null });
  });

  it('when the check could not be made, it says so and offers none', () => {
    const r = siteView(noLinks, { accountId: BAD_ACCOUNT, now: bad.as_of }, OUTFITTER, undefined, {
      link: { gate: 'unknown', hiddenCheckIds: [] },
    }).settings.rows.find((x) => x.label === 'Public link')!;
    expect(r.value).toBe(SITE_COPY.publicLink.unknown);
    expect(r.publicLink).toEqual({ url: null, mintCheckId: null });
  });

  it('after a hide of an earlier check’s link, a new one is offered for the latest', () => {
    const r = siteView(noLinks, { accountId: BAD_ACCOUNT, now: bad.as_of }, OUTFITTER, undefined, {
      link: { gate: 'open', hiddenCheckIds: ['an-earlier-check'] },
    }).settings.rows.find((x) => x.label === 'Public link')!;
    expect(r.value).toBe(SITE_COPY.publicLink.none);
    expect(r.publicLink).toEqual({ url: null, mintCheckId: latestCheck.id });
  });

  it('when the latest check’s own link is hidden, it says a later check can have one', () => {
    const r = siteView(noLinks, { accountId: BAD_ACCOUNT, now: bad.as_of }, OUTFITTER, undefined, {
      link: { gate: 'open', hiddenCheckIds: [latestCheck.id] },
    }).settings.rows.find((x) => x.label === 'Public link')!;
    expect(r.value).toBe(SITE_COPY.publicLink.hiddenLatest);
    expect(r.publicLink).toEqual({ url: null, mintCheckId: null });
  });

  it('a live link beside a withdrawn one is shown, and no new one is offered', () => {
    const r = siteView(bad, { accountId: BAD_ACCOUNT, now: bad.as_of }, OUTFITTER, undefined, {
      link: { gate: 'withdrawn', hiddenCheckIds: [] },
    }).settings.rows.find((x) => x.label === 'Public link')!;
    expect(r.publicLink?.url).toContain('/r/example-outfitter-25oct');
    expect(r.publicLink?.mintCheckId).toBeNull();
  });

  it('a developer is not told about a withdrawn link', () => {
    const v = siteView(
      asRole(noLinks, 'developer'),
      { accountId: BAD_ACCOUNT, now: bad.as_of, seatId: owner.id },
      OUTFITTER,
      undefined,
      { link: { gate: 'withdrawn', hiddenCheckIds: [] } },
    );
    expect(v.settings.rows.find((x) => x.label === 'Public link')).toBeUndefined();
  });

  it('a partial latest check cannot be published: no link is offered, and the row says why (D-14)', () => {
    const partial = {
      ...noLinks,
      checks: noLinks.checks.map((c) =>
        c.id === latestCheck.id ? { ...c, status: 'partial' as const } : c,
      ),
    };
    // The row used to vanish, and the page did not say why (QA dashboard walk D-14, F-277).
    expect(row(partial)!.value).toBe(
      'The latest check is partial, and only a finished check can be published. A link can be made from a later check that finishes.',
    );
    expect(row(partial)!.publicLink!.mintCheckId).toBeNull();
  });

  it('a latest check partial for its page cap alone is offered a link, as a finished one is (S-511)', () => {
    const capped = {
      ...noLinks,
      checks: noLinks.checks.map((c) =>
        c.id === latestCheck.id
          ? {
              ...c,
              status: 'partial' as const,
              coverage: {
                ...c.coverage!,
                stopped: { page_cap: 500, at_cap: true, time_ran_out: false, site_stopped: false },
                jobs: { crawl: true, crawler_tests: true },
              },
            }
          : c,
      ),
    };
    expect(row(capped)!.value).toBe(SITE_COPY.publicLink.none);
    expect(row(capped)!.publicLink!.mintCheckId).toBe(latestCheck.id);
  });
});

describe('the head’s facts card (v2-site.html, "This check")', () => {
  const rows = (f: { rows: { label: string; value: string; note: string | null }[] }) =>
    f.rows.map((r) => [r.label, r.value, r.note]);

  it('on the day of the check: both grades, each beside the one before, the scored crawlers in, the next check', () => {
    const v = siteView(bad, { accountId: BAD_ACCOUNT, now: bad.as_of }, OUTFITTER);
    expect(v.header.facts.title).toBe('This check');
    // Thursday's scores are today's less their moves, 79 + 1 and 22 + 19; the letters are the ones
    // Thursday's stored result carries (ai_readability.grade "D" at 41 in the bad-site fixture).
    expect(rows(v.header.facts)).toEqual([
      ['Technical SEO', 'B 79', 'B+ 80 on Thu'],
      ['AI readability', 'F 22', 'D 41 on Thu'],
      // OAI-SearchBot and ChatGPT-User are served (thin); PerplexityBot is challenged and
      // Claude-SearchBot disallowed. The two training crawlers are not scored.
      ['Scored AI crawlers', '2 of 4 get in', null],
      ['Next check', 'Fri 6 Nov around 06:00 EST', null],
    ]);
  });

  it('days after it, the card names the check it reads', () => {
    const later = new Date(Date.parse(bad.as_of) + 3 * 86_400_000).toISOString();
    const v = siteView(bad, { accountId: BAD_ACCOUNT, now: later }, OUTFITTER);
    expect(v.header.facts.title).toBe('Last check, Fri 30 Oct');
  });
});

describe('grades by check (v2-site.html)', () => {
  it('lists each check newest first: when, in the account’s zone, why it ran, and both grades', () => {
    const v = siteView(bad, { accountId: BAD_ACCOUNT, now: bad.as_of }, OUTFITTER);
    expect(v.history.title).toBe('Grades by check');
    expect(v.history.sub).toBe('6 checks since Sat 24 Oct · newest first');
    // finished_at in UTC, less four hours (EDT until 1 Nov): 10:02Z is 06:02, 02:34Z on the 25th is
    // 22:34 on the 24th.
    expect(v.history.rows.map((r) => [r.when, r.why, r.seo, r.ai])).toEqual([
      ['Fri 30 Oct 06:02 EDT', 'Scheduled check', 'B 79', 'F 22'],
      ['Thu 29 Oct 08:42 EDT', 'Re-check you asked for', 'B+ 80', 'D 41'],
      ['Wed 28 Oct 16:04 EDT', 'Re-check after a fix', 'B+ 80', 'D 41'],
      ['Tue 27 Oct 10:32 EDT', 'Re-check you asked for', 'B+ 80', 'D 41'],
      ['Mon 26 Oct 09:14 EDT', 'Re-check you asked for', 'B 79', 'D 41'],
      ['Sat 24 Oct 22:34 EDT', 'First check', 'B 79', 'D 41'],
    ]);
  });
});

describe('grades by check, past the six it shows', () => {
  it('says how many of how many it lists, so the bound is not silent', () => {
    const d = structuredClone(bad);
    const first = d.checks.find((c) => c.site_id === OUTFITTER && c.trigger === 'first_audit')!;
    d.checks.push({
      ...structuredClone(first),
      id: 'c0000000-0000-4000-8000-0000000000e1',
      trigger: 'manual',
      finished_at: '2026-10-25T12:00:00Z',
      started_at: '2026-10-25T11:58:00Z',
    });
    const v = siteView(d, { accountId: BAD_ACCOUNT, now: bad.as_of }, OUTFITTER);
    expect(v.history.sub).toBe('The last 6 of 7 checks · newest first');
    expect(v.history.rows).toHaveLength(6);
  });
});

describe('what the check read (v2-site.html)', () => {
  it('reads each line from the result: pages and their templates, the crawler sample, the link graph, the text', () => {
    const v = siteView(bad, { accountId: BAD_ACCOUNT, now: bad.as_of }, OUTFITTER);
    expect(v.read?.title).toBe('What the check read');
    expect(v.read?.rows.map((r) => [r.label, r.value])).toEqual([
      // coverage: 214 discovered, 214 crawled, 214 gradeable; the four templates in stored order.
      [
        'Pages',
        '214 of 214 found, every one graded · Homepage 1, Collections 42, Products 158, Blog 13',
      ],
      // sample_strategy stratified_by_template, pages_sampled 50.
      ['Crawler tests', '50 pages, sampled by template'],
      ['Internal links', '779'],
      ['Orphan pages', '7 with no link in'],
      ['Deeper than three clicks', '3 pages · average depth 2.4'],
      ['Generic anchor text', '38% of links'],
      ['Text without JavaScript', '31% of the site’s text'],
    ]);
  });

  it('names the templates the result holds, and says how many were graded when some were not', () => {
    const d = structuredClone(bad);
    const c = d.checks
      .filter((x) => x.site_id === OUTFITTER)
      .sort((a, b) => Date.parse(a.finished_at!) - Date.parse(b.finished_at!))
      .at(-1)!;
    c.coverage!.templates = [
      { template_key: '/', label: 'Homepage', pages: 1 },
      { template_key: '/docs/{slug}', label: 'Docs', pages: 213 },
    ];
    c.coverage!.gradeable = 200;
    c.coverage!.excluded = [{ kind: 'thin', count: 14 }];
    const v = siteView(d, { accountId: BAD_ACCOUNT, now: bad.as_of }, OUTFITTER);
    expect(v.read?.rows[0]).toEqual({
      label: 'Pages',
      value: '214 of 214 found, 200 graded · Homepage 1, Docs 213',
    });
  });
});

describe('the head while a check runs (v2-site.html, "Re-checking")', () => {
  // At 20:03Z on 28 Oct, check 0004 (fix_recheck, queued 20:02:10Z, started 20:02:15Z) is running;
  // Fix 2 was marked done at 20:02:00Z. The latest result is Tuesday's 0003, which ran 14:30:04Z to
  // 14:32:20Z: two minutes, rounded.
  const v = siteView(bad, { accountId: BAD_ACCOUNT, now: '2026-10-28T20:03:00Z' }, OUTFITTER);

  it('says what is being re-checked and how long the last check took, and names no verdict', () => {
    expect(v.header.title).toBe(
      'Re-checking example-outfitter.com after Fix 2 was marked done. The last check took about 2 minutes.',
    );
    expect(v.header.verdicts).toEqual([]);
  });

  it('puts where the check is beside it, and what it will be compared with', () => {
    expect(v.header.facts.title).toBe('Where it is');
    expect(v.header.facts.rows.map((r) => [r.label, r.value, r.note])).toEqual([
      ['Asked for', '16:02 EDT', null],
      ['Now', 'running', null],
      ['Compared with', 'Tue 27 Oct 10:32 EDT', null],
    ]);
  });

  it('keeps every action the page had, so no request changes while it runs', () => {
    const idle = siteView(bad, { accountId: BAD_ACCOUNT, now: '2026-10-28T20:01:00Z' }, OUTFITTER);
    expect(v.header.actions.map((a) => [a.label, a.method, a.href])).toEqual(
      idle.header.actions.map((a) => [a.label, a.method, a.href]),
    );
  });
});
