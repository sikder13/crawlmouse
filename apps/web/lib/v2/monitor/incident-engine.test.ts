/** Issue #678: what each change comes to, when a condition has ended, and what an incident says. */
import { describe, expect, it } from 'vitest';
import type { Change, Verdict } from '@crawlmouse/types/v2';
import { FIVE_PARTS } from './five-parts';
import {
  decide,
  hasCause,
  levelsOf,
  lostMostText,
  MANUAL_LOOK_SEEN,
  readCauseKey,
  seenBy,
  type CauseKey,
  type CheckFacts,
  type Evidence,
  type WatchedState,
} from './incident-engine';
import type { Incident, Level } from './incidents';

const SITE = '00000000-0000-4000-8000-0000000000aa';
const LOOK = '00000000-0000-4000-8000-0000000000bb';
const CHECK = '00000000-0000-4000-8000-0000000000c2';
const BEFORE = '00000000-0000-4000-8000-0000000000c1';
const T0 = Date.parse('2026-12-01T10:00:00.000Z');
const at = (minutes: number) => new Date(T0 + minutes * 60_000).toISOString();

let ids = 0;
const change = (over: Partial<Change>): Change => ({
  id: `00000000-0000-4000-8000-${String(++ids).padStart(12, '0')}`,
  site_id: SITE,
  check_id: null,
  previous_check_id: null,
  detected_at: at(0),
  kind: 'changed',
  severity: null,
  subject: 'crawler_access',
  summary: 'A change',
  where: 'robots.txt',
  pages_affected: 0,
  ua: null,
  grade_deltas: [],
  cause: null,
  fix_id: null,
  notified: null,
  source: null,
  ...over,
});
const robots = (ua: string | null, went: string[], came: string[], over: Partial<Change> = {}) =>
  change({
    ua,
    look_id: LOOK,
    source: 'hourly_robots_read',
    evidence: { class: 'declared', pointer: '/robots.txt' },
    before: went,
    after: came,
    ...over,
  });
const page = (went: string[], came: string[], over: Partial<Change> = {}) =>
  change({
    subject: 'page_state',
    look_id: LOOK,
    source: 'daily_look',
    where: '/pricing',
    evidence: { class: 'simulated', pointer: '/pricing' },
    before: went,
    after: came,
    ...over,
  });
const daily = (ua: string, went: string[], came: string[], over: Partial<Change> = {}) =>
  page(went, came, { subject: 'crawler_access', ua, where: '/products/*', ...over });
const checked = (over: Partial<Change>) =>
  change({ check_id: CHECK, previous_check_id: BEFORE, where: 'all pages', ...over });
const grade = (from: 'A' | 'B' | 'B+' | 'C' | 'D', to: typeof from, over: Partial<Change> = {}) =>
  checked({
    subject: 'grade',
    grade_deltas: [
      { grade: 'technical_seo', from_score: 80, to_score: 70, from_grade: from, to_grade: to },
    ],
    ...over,
  });

const watched = (over: Partial<WatchedState['state'] & object> = {}, readAt = at(0)) => [
  { path: '/pricing', state: { status: 200, words: 300, crawlers: {}, ...over }, readAt },
];
const facts = (verdicts: Record<string, Verdict>, minutes: number, words = 0): CheckFacts => ({
  finishedAt: at(minutes),
  verdicts,
  words: words > 0 ? [{ ua: null, path: '/pricing', words }] : [],
});
const evidence = (history: Change[], over: Partial<Evidence> = {}): Evidence => ({
  siteId: SITE,
  history: [...history].sort((a, b) => Date.parse(b.detected_at) - Date.parse(a.detected_at)),
  own: new Set(history.map((c) => c.id)),
  pages: watched(),
  readsPages: false,
  robots: { body: '', readAt: null },
  checks: new Map(),
  checkId: null,
  templates: new Map(),
  reopened: new Set(),
  ...over,
});
const incident = (key: CauseKey, level: Level, over: Partial<Incident> = {}): Incident => ({
  id: `incident-${JSON.stringify(key)}`,
  site_id: SITE,
  cause_key: JSON.stringify(key),
  level,
  opened_at: at(2),
  last_seen_at: at(2),
  acknowledged_at: null,
  closed_at: null,
  close_reason: null,
  ...over,
});
const keys = (e: Evidence, incidents: Incident[] = []) =>
  decide(e, incidents).sight.map((s) => [s.cause.level, readCauseKey(s.cause.cause_key)]);

describe('levels', () => {
  const verdicts = (now: Record<string, Verdict>, before: Record<string, Verdict>) => ({
    checkId: CHECK,
    checks: new Map([
      [CHECK, facts(now, 0)],
      [BEFORE, facts(before, -1440)],
    ]),
  });

  it.each<[string, Change, Partial<Evidence>, Level[]]>([
    [
      'robots.txt blocks a search crawler',
      robots('Googlebot', [], ['Disallow: /']),
      {},
      ['urgent'],
    ],
    [
      'a watched page blocks a search crawler',
      page(['OAI-SearchBot allowed'], ['OAI-SearchBot blocked']),
      {},
      ['urgent'],
    ],
    [
      'a watched page refuses a search crawler',
      page(['PerplexityBot allowed'], ['PerplexityBot refused']),
      {},
      ['urgent'],
    ],
    [
      'the daily look finds a search crawler blocked on two pages',
      daily('OAI-SearchBot', ['/: allowed', '/a: allowed'], ['/: blocked', '/a: blocked']),
      {},
      ['urgent', 'urgent'],
    ],
    [
      'a check finds a search crawler blocked',
      checked({ kind: 'opened', severity: 'bad', ua: 'OAI-SearchBot' }),
      verdicts({ 'OAI-SearchBot': 'blocked_by_ua_rule' }, { 'OAI-SearchBot': 'allowed' }),
      ['urgent'],
    ],
    ['a watched page loses most of its text', page(['words 300'], ['words 149']), {}, ['urgent']],
    [
      'the daily look finds text gone',
      daily('OAI-SearchBot', ['/a: 400 words'], ['/a: 12 words'], { subject: 'text_without_js' }),
      {},
      ['urgent'],
    ],
    ['a grade letter moves', grade('B', 'C'), {}, ['worth_knowing']],
    [
      'robots.txt lets a search crawler in',
      robots('OAI-SearchBot', ['Disallow: /'], []),
      {},
      ['for_the_record'],
    ],
    [
      'one page challenges one search crawler',
      page(['OAI-SearchBot allowed'], ['OAI-SearchBot challenged']),
      {},
      ['worth_knowing'],
    ],
    [
      'one page nobody watches blocks one search crawler',
      daily('OAI-SearchBot', ['/a: allowed'], ['/a: blocked']),
      {},
      ['worth_knowing'],
    ],
    [
      'robots.txt changes on a path nobody watches',
      robots(null, [], ['Disallow: /cart']),
      {},
      ['for_the_record'],
    ],
    [
      'a check finds a robots.txt edit that moved no crawler',
      checked({
        cause: { text: 'x', changed_at: null, diff: { removed: [], added: ['# note'] } },
      }),
      {},
      ['for_the_record'],
    ],
    [
      'robots.txt blocks a training crawler',
      robots('GPTBot', [], ['Disallow: /']),
      {},
      ['for_the_record'],
    ],
    [
      'a page blocks a training crawler',
      page(['GPTBot allowed'], ['GPTBot blocked']),
      {},
      ['for_the_record'],
    ],
    [
      'a check finds a training crawler blocked',
      checked({ kind: 'opened', severity: 'warn', ua: 'ClaudeBot' }),
      verdicts({ ClaudeBot: 'blocked_by_ua_rule' }, { ClaudeBot: 'allowed' }),
      ['for_the_record'],
    ],
  ])('%s', (_what, c, over, levels) => {
    expect(levelsOf(c, evidence([c], over))).toEqual(levels);
  });

  it('a proven fix reopening is worth knowing, and one never proven is left alone', () => {
    const c = checked({
      kind: 'opened',
      severity: 'warn',
      subject: 'structure',
      fix_id: LOOK,
    });
    expect(levelsOf(c, evidence([c], { reopened: new Set([LOOK]) }))).toEqual(['worth_knowing']);
    expect(levelsOf(c, evidence([c]))).toEqual([]);
  });

  it.each<[string, Change, Partial<Evidence>]>([
    [
      'new orphans, even of a proven fix',
      checked({ kind: 'opened', severity: 'warn', subject: 'orphans', fix_id: LOOK }),
      { reopened: new Set([LOOK]) },
    ],
    ['a grade that keeps its letter', grade('B', 'B+'), {}],
    ['a page that keeps half its text', page(['words 300'], ['words 150']), {}],
    ['a page that changes its status', page(['status 200'], ['status 404']), {}],
    ['a new baseline', checked({ kind: 'baseline', subject: 'grade' }), {}],
    [
      'a crawler our own rate slowed',
      checked({ kind: 'opened', severity: 'bad', ua: 'OAI-SearchBot' }),
      verdicts({ 'OAI-SearchBot': 'rate_limited' }, { 'OAI-SearchBot': 'allowed' }),
    ],
  ])('leaves %s alone', (_what, c, over) => {
    const e = evidence([c], over);
    expect(levelsOf(c, e)).toEqual([]);
    expect(decide(e, []).sight).toEqual([]);
  });

  it('a check names the pages that lost their text, by the words read before', () => {
    const c = checked({
      kind: 'opened',
      severity: 'bad',
      subject: 'text_without_js',
      fix_id: LOOK,
    });
    const over = (now: number) => ({
      checkId: CHECK,
      checks: new Map([
        [CHECK, facts({}, 0, now)],
        [BEFORE, facts({}, -1440, 500)],
      ]),
    });
    expect(keys(evidence([c], over(40)))).toEqual([['urgent', ['text', null, 500, '/pricing']]]);
    expect(keys(evidence([c], over(400)))).toEqual([]);
  });

  it('judges a robots.txt rule on the watched pages, with the rules that stayed', () => {
    const body = 'User-agent: *\nDisallow: /p\nAllow: /pricing\n';
    const c = robots(null, [], ['Disallow: /p']);
    expect(levelsOf(c, evidence([c], { robots: { body, readAt: at(0) } }))).toEqual([
      'for_the_record',
    ]);
    // The stored file is the one before the change when a manual look found it.
    const open = robots('Googlebot', ['Allow: /pricing'], []);
    expect(levelsOf(open, evidence([open], { robots: { body, readAt: null } }))).toEqual([
      'urgent',
    ]);
  });
});

describe('causes', () => {
  it('one rule for every crawler is one urgent cause, with what its confirm read looks for', () => {
    const c = robots(null, [], ['Disallow: /']);
    const { sight } = decide(evidence([c]), []);
    const uas = [
      'Bingbot',
      'ChatGPT-User',
      'Claude-SearchBot',
      'Googlebot',
      'OAI-SearchBot',
      'PerplexityBot',
    ];
    expect(sight).toHaveLength(1);
    expect(readCauseKey(sight[0]!.cause.cause_key)).toEqual(['blocked', 'robots', uas]);
    expect(sight[0]!.condition).toEqual({
      kind: 'blocked',
      via: 'robots',
      uas,
      paths: ['/pricing'],
    });
    expect(Object.keys(sight[0]!.parts).sort()).toEqual([...FIVE_PARTS].sort());
    expect(sight[0]!.parts.likely_cause).toContain('Disallow: /');
  });

  it('a page robots.txt closes is robots.txt’s cause, whichever look saw it', () => {
    const c = page(['Googlebot allowed'], ['Googlebot blocked']);
    const body = 'User-agent: Googlebot\nDisallow: /\n';
    expect(keys(evidence([c], { robots: { body, readAt: null } }))).toEqual([
      ['urgent', ['blocked', 'robots', ['Googlebot']]],
    ]);
  });

  it('a newer change about the same thing replaces an older one', () => {
    const shut = robots('Googlebot', [], ['Disallow: /'], { detected_at: at(0) });
    const open = robots('Googlebot', ['Disallow: /'], [], { detected_at: at(60) });
    expect(keys(evidence([shut, open]))).toEqual([]);
    const again = robots('Googlebot', [], ['Disallow: /'], { detected_at: at(120) });
    expect(keys(evidence([shut, open, again]))).toEqual([
      ['urgent', ['blocked', 'robots', ['Googlebot']]],
    ]);
  });

  const checks = new Map([
    [CHECK, facts({ 'OAI-SearchBot': 'allowed' }, 0)],
    [BEFORE, facts({ 'OAI-SearchBot': 'blocked_by_ua_rule' }, -1440)],
  ]);
  it.each<[string, Change, Partial<Evidence>]>([
    ['robots.txt', robots('OAI-SearchBot', ['Disallow: /'], []), {}],
    ['robots.txt, for every crawler', robots(null, ['Disallow: /'], []), {}],
    ['robots.txt, for a training crawler', robots('GPTBot', ['Disallow: /'], []), {}],
    ['a watched page', page(['OAI-SearchBot blocked'], ['OAI-SearchBot allowed']), {}],
    ['a page nobody watches', daily('OAI-SearchBot', ['/a: refused'], ['/a: allowed']), {}],
    [
      'a check',
      checked({ kind: 'resolved', severity: 'info', ua: 'OAI-SearchBot' }),
      { checkId: CHECK, checks },
    ],
  ])('a crawler let in by %s opens nothing, and the old alerts leave it out', (_by, c, over) => {
    const e = evidence([c], over);
    expect(decide(e, [])).toEqual({ recover: [], supersede: [], sight: [] });
    expect(hasCause(c, e)).toBe(true);
  });

  it('a crawler let in opens nothing beside an incident stored for an earlier time it was', () => {
    const stored = incident(['moved', 'OAI-SearchBot', 'allowed', 'robots'], 'worth_knowing');
    const open = robots('OAI-SearchBot', ['Disallow: /'], [], { detected_at: at(60) });
    expect(decide(evidence([open]), [stored])).toEqual({ recover: [], supersede: [], sight: [] });
  });

  it('an urgent change is seen again by the next successful read, and only by one', () => {
    const c = robots('Googlebot', [], ['Disallow: /']);
    const body = 'User-agent: Googlebot\nDisallow: /\n';
    const next = (readAt: string | null) =>
      evidence([c], { own: new Set(), robots: { body, readAt } });
    expect(decide(next(at(60)), []).sight).toMatchObject([{ at: at(60) }]);
    expect(decide(next(null), []).sight).toEqual([]);
  });

  it('no level but urgent is seen again by a later look', () => {
    const c = robots('GPTBot', [], ['Disallow: /']);
    const body = 'User-agent: GPTBot\nDisallow: /\n';
    const later = { own: new Set<string>(), robots: { body, readAt: at(60) } };
    expect(decide(evidence([c], later), []).sight).toEqual([]);
  });

  it('nothing is sighted for a crawler an incident already answers for', () => {
    const c = robots('Googlebot', [], ['Disallow: /']);
    const both: CauseKey = ['blocked', 'robots', ['Bingbot', 'Googlebot']];
    const accepted = { closed_at: at(-60), close_reason: 'accepted' as const };
    const ended = { closed_at: at(5), close_reason: 'recovered' as const };
    const old = { closed_at: at(-60), close_reason: 'recovered' as const };
    expect(keys(evidence([c]), [incident(both, 'urgent', accepted)])).toEqual([]);
    expect(keys(evidence([c]), [incident(both, 'urgent', ended)])).toEqual([]);
    expect(keys(evidence([c]), [incident(both, 'urgent', old)])).toEqual([
      ['urgent', ['blocked', 'robots', ['Googlebot']]],
    ]);
    // An open one is seen again under its own key.
    const open = incident(both, 'urgent', { last_seen_at: at(-5), opened_at: at(-5) });
    expect(keys(evidence([c]), [open])).toEqual([['urgent', both]]);
  });
});

describe('what ends an incident', () => {
  const ends = (e: Evidence, i: Incident) => decide(e, [i]).recover.map((r) => r.at);
  const byRobots = incident(['blocked', 'robots', ['Googlebot']], 'urgent');
  const byPage = incident(['blocked', 'page', ['OAI-SearchBot']], 'urgent');
  const text = incident(['text', null, 300, '/pricing'], 'urgent');

  it('robots.txt read again without the rule, and not a look that did not read it', () => {
    const read = (body: string, readAt: string | null) =>
      evidence([], { robots: { body, readAt } });
    const shut = 'User-agent: Googlebot\nDisallow: /\n';
    expect(ends(read('', at(60)), byRobots)).toEqual([at(60)]);
    expect(ends(read('', null), byRobots)).toEqual([]);
    expect(ends(read(shut, at(60)), byRobots)).toEqual([]);
    // A read from before the incident was last seen says nothing about it.
    expect(ends(read('', at(1)), byRobots)).toEqual([]);
  });

  it('every page letting the crawler in again', () => {
    const open = page(['OAI-SearchBot blocked'], ['OAI-SearchBot allowed'], {
      detected_at: at(60),
    });
    const state = (to: 'allowed' | 'blocked') => ({
      pages: watched({ crawlers: { 'OAI-SearchBot': to } }, at(60)),
    });
    expect(ends(evidence([open], state('allowed')), byPage)).toEqual([at(60)]);
    expect(ends(evidence([open], state('blocked')), byPage)).toEqual([]);
    const challenged = page(['OAI-SearchBot blocked'], ['OAI-SearchBot challenged'], {
      detected_at: at(60),
    });
    expect(ends(evidence([challenged]), byPage)).toEqual([]);
  });

  it.each<[Verdict, string[]]>([
    ['allowed', [at(60)]],
    ['blocked_by_ua_rule', []],
    ['rate_limited', []],
    ['not_measured', []],
    ['disallowed_by_robots', []],
  ])('a check that reads the crawler as %s', (verdict, times) => {
    const checks = new Map([[CHECK, facts({ 'OAI-SearchBot': verdict }, 60)]]);
    expect(ends(evidence([], { checkId: CHECK, checks }), byPage)).toEqual(times);
  });

  it('a page with at least half its text back', () => {
    const words = (n: number, over = {}) =>
      evidence([], { pages: watched({ words: n, ...over }, at(60)) });
    expect(ends(words(150), text)).toEqual([at(60)]);
    expect(ends(words(149), text)).toEqual([]);
    expect(ends(words(300, { status: 404 }), text)).toEqual([]);
  });

  it('a letter that moves back; one that moves on is superseded, and a drop always opens', () => {
    const fell = incident(['grade', 'technical_seo', 'B', 'C'], 'worth_knowing');
    const later = { detected_at: at(60) };
    const back = decide(evidence([grade('C', 'B', later)]), [fell]);
    expect(back).toMatchObject({ recover: [{ at: at(60) }], supersede: [], sight: [] });
    const on = decide(evidence([grade('C', 'D', later)]), [fell]);
    expect(on).toMatchObject({ recover: [], supersede: [{ id: fell.id }] });
    expect(on.sight).toHaveLength(1);
    const rose = incident(['grade', 'technical_seo', 'C', 'B'], 'worth_knowing');
    const drop = decide(evidence([grade('B', 'C', later)]), [rose]);
    expect(drop.recover).toHaveLength(1);
    expect(drop.sight).toHaveLength(1);
  });

  it('a check that resolves the fix, and robots.txt put back as it was', () => {
    const fix = incident(['fix', LOOK], 'worth_knowing');
    const resolved = checked({
      kind: 'resolved',
      severity: 'info',
      subject: 'structure',
      fix_id: LOOK,
      detected_at: at(60),
    });
    expect(ends(evidence([resolved]), fix)).toEqual([at(60)]);

    const edit = robots(null, [], ['Disallow: /cart']);
    const undo = robots(null, ['Disallow: /cart'], [], { detected_at: at(60) });
    const [first] = decide(evidence([edit]), []).sight;
    const open = incident(readCauseKey(first!.cause.cause_key)!, 'for_the_record');
    expect(ends(evidence([edit, undo]), open)).toEqual([at(60)]);
  });

  it('a crawler let back in recovers its incident and opens none', () => {
    const shut = robots('Googlebot', [], ['Disallow: /'], { detected_at: at(0) });
    const open = robots('Googlebot', ['Disallow: /'], [], { detected_at: at(60) });
    const e = evidence([shut, open], { robots: { body: '', readAt: at(60) } });
    expect(decide(e, [byRobots])).toMatchObject({ recover: [{ at: at(60) }], sight: [] });
    // Again, once it has been stored: a retry does nothing.
    const closed = { ...byRobots, closed_at: at(60), close_reason: 'recovered' as const };
    expect(decide(e, [closed])).toEqual({ recover: [], supersede: [], sight: [] });
  });
});

describe('what a reader is told', () => {
  it.each([
    [
      { source: 'hourly_robots_read', look_id: LOOK },
      'hourly_robots_day',
      'Hourly robots.txt read',
    ],
    [{ source: 'full_audit' }, null, 'Full audit'],
    [{ source: null, look_id: LOOK }, 'manual_look', MANUAL_LOOK_SEEN],
    [{ source: null, look_id: LOOK }, 'daily_look', 'Daily watch'],
    [{ source: null, look_id: LOOK }, 'hourly_robots_day', 'Hourly robots.txt read'],
    [{ source: null, look_id: null }, null, null],
    [{ source: 'weekly_look', look_id: LOOK }, 'manual_look', null],
  ] as const)('how %j of a %s was seen', (row, kind, text) => {
    expect(seenBy(row, kind)).toBe(text);
  });

  it('calls it most of the text under a half, and reads no key it did not write', () => {
    expect([lostMostText(100, 49), lostMostText(100, 50)]).toEqual([true, false]);
    for (const key of ['robots:GPTBot', '[]', '["blocked","robots",[]]', '["other"]']) {
      expect(readCauseKey(key)).toBeNull();
    }
  });
});
