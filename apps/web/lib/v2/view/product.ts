/**
 * The Product page as data (note 030): the approved design's example, read from the bad-site
 * fixture's first audit (check …001, example-outfitter.com) and the records around it, so every
 * figure on the page is the example's own and none is typed. The page labels it as an example
 * wherever it is shown.
 *
 * The AI readability letter is the engine's own: `aiLetter` (engine build/ai-letter.ts), the letter
 * grade version 2.3.0 gives from Access, Readable and Signals, over the example check's stored
 * parts. Quotable is shown as findings and is not in the score, as that version shows it.
 *
 * Marks come from the capability table and the Goal 1 switch (`taggedWith(features)`); plan limits
 * from `GATES`, prices from `prices.ts`, the trial from `TRIAL_DAYS`.
 */
import {
  technicalSeoShown,
  type AccessTest,
  type AiReadability,
  type Change,
  type Check,
  type CrawlerResult,
  type Fix,
  type FixtureDataset,
  type PageResult,
} from '@crawlmouse/types/v2';
import { seoOf } from './checks';
import { exampleAiLetter } from './example-ai';
import { AGENCY_MONTHLY, EXTRA_SEAT, PRO_MONTHLY, usd } from '../../billing/prices';
import { TRIAL_DAYS } from '../../billing/state-machine';
import { GATES } from '../../entitlement-v2';
import { TRIAL_REMINDER_DAYS_BEFORE_END } from '../../auth/constants';
import { compareGroups } from '../copy/pricing';
import { PRODUCT_COPY as COPY } from '../copy/product';
import { ALERT_LABELS } from '../copy/site';
import { ALL_SHOWN, isSoon, ruleSoon, type Features } from '../features';
import { findCheck, fixture, sinceStart } from '../fixtures';
import {
  clock,
  dayDate,
  dayMonth,
  dayTimeUtc,
  duration,
  percent,
  testedAt,
  weekdayTime,
  weekdayTimeZoned,
} from '../format';
import { CHECKS } from '../recordings';
import { letterFor, wholeScore } from '../letters';
import { CONFIRM_READ_DELAY_MS } from '../monitor/confirm-read';
import { NO_SPRINT, type SprintPublic } from '../sprint-public';
import { capitalise, count, numberWord, plural } from '../words';
import { comingLabel, footerComing, taggedWith } from './agencies';
import {
  exampleAlertParts,
  exampleAlertTime,
  exampleRobotsChange,
  type AlertPart,
} from './example-alert';
import { pricingView, type PlanAction, type PricingFlags } from './pricing';
import { effortText } from './segment/fixes';

export type Tone = 'ok' | 'thin' | 'ch' | 'bad';
export type HeroKey = 'thin' | 'ch' | 'bad' | 'ok';

export interface RawLine {
  text: string;
  /** The line the state turns on: drawn highlighted. */
  hot?: boolean;
}

export interface HeroState {
  key: HeroKey;
  tab: string;
  tone: Tone;
  ua: string;
  /** What the tab names under the crawler: the page asked for, or robots.txt when none was. */
  target: string;
  /** The browser render the left pane draws. */
  page: 'product' | 'home' | 'blog';
  url: string;
  when: string;
  rendered: number;
  got: number;
  /** The response as kept: status, headers, the body excerpt; null where the example keeps none. */
  raw: RawLine[] | null;
  /** Said in place of a raw response the example does not keep. */
  rawNote: string | null;
  cause: string;
  fix: string | null;
  sent: string;
}

export interface CrawlerRow {
  ua: string;
  group: string;
  tone: Tone;
  verdict: string;
  /** The access test the audit kept for this crawler, as shown when it is selected; null if none. */
  evidence: {
    page: string;
    status: number;
    text: string;
    headers: string[];
    sentAs: string;
    tested: string;
    body: string;
    limit: string | null;
  } | null;
  cause: string;
}

export interface GradePart {
  key: 'access' | 'readable' | 'signals';
  name: string;
  what: string;
  score: number;
  max: number;
}

export interface TemplateRow {
  label: string;
  pages: number;
  tone: Tone;
  state: string;
  examples: { path: string; raw: number; rendered: number; share: number; tone: Tone }[];
  jsOnly: string[];
}

export interface LogLine {
  /** Milliseconds from the start; null for the crawl, whose end the record does not keep. */
  at: number | null;
  time: string;
  what: string;
  text: string;
  tone: Tone | 'acc' | null;
}

export interface PlanCell {
  text: string;
  mark: string | null;
}

export interface ProductView {
  title: string;
  description: string;
  example: { host: string; date: string; label: string };
  hero: {
    h1: { rendered: number; got: number };
    sub: string;
    states: HeroState[];
    /** Shown beside the crawler's pane while `nojs` is marked coming; null when it is live. */
    nojsMark: string | null;
  };
  crawlers: CrawlerRow[];
  grade: {
    technical: { letter: string; score: number };
    /** The engine's three-part letter; null while the switch hides `ai_letter`. */
    ai: { letter: string; score: number; got: number; outOf: number } | null;
    aiMark: string | null;
    parts: GradePart[];
    quotable: { text: string; passing: number; total: number }[];
    /** The without-JavaScript comparison by template; empty while the switch hides `nojs`. */
    templates: TemplateRow[];
    siteShare: number;
    sampled: number;
  };
  fix: {
    rank: number;
    of: number;
    title: string;
    section: string;
    pages: number;
    effort: string | null;
    packet: { head: string; lines: string[] }[];
  };
  recheck: {
    fix: number;
    title: string;
    done: string;
    rechecked: string;
    before: string;
    after: string;
  } | null;
  watch: {
    /** The section's lead while the daily watch and incidents are on for everyone; else absent. */
    lead?: string;
    schedule: string;
    rules: { text: string; on: boolean; mark: string | null }[];
    slack: { on: boolean; mark: string | null } | null;
    email: {
      from: string;
      subject: string;
      cause: string;
      /** While incidents are on for everyone, the message's five parts, in place of `cause`. */
      parts?: AlertPart[];
      added: string[];
    };
  };
  /** The comparison's Watching cell for us while incidents are on for everyone; else absent. */
  watching?: string;
  /** The promises under the alerts, each marked while what it names is coming. */
  promises: { head: string; text: string; mark: string | null }[];
  log: {
    total: string;
    totalMs: number;
    lines: LogLine[];
    crawlFrom: number;
    crawlTo: number;
    pages: number;
    cta: string;
  };
  agency: {
    lead: string;
    clients: string;
    /** The mark on reports from the agency's own domain (`client_report_page`); null once built. */
    brandMark: string | null;
    rows: {
      host: string;
      client: string;
      technical: { letter: string; score: number };
      /** The AI letter, or null where the check withholds it. */
      ai: { letter: string; score: number } | null;
      aiNote: string | null;
      since: string;
      sinceTone: Tone | null;
      report: string;
    }[];
    report: {
      head: string;
      client: string;
      host: string;
      week: string;
      opened: { text: string; detected: string } | null;
      withheld: string | null;
    };
  } | null;
  plans: {
    head: { name: string; price: string }[];
    rows: { label: string; cells: PlanCell[] }[];
    trialLengthDays: number;
    /** Each plan's button for a signed-out reader, as /pricing decides it (`pricingView`). */
    actions: PlanAction[];
  };
  /** Whether the switch lets the page name the AI readability letter (`ai_letter`). */
  aiShown: boolean;
  /** The shared footer line's mark (`footerComing`). */
  footerComing: string | null;
  faq: { q: string; a: string }[];
  /**
   * The closing block's two grades of the example (note 101): the figures the grade chapter shows,
   * `ai` null where the switch hides the AI letter.
   */
  closing: {
    technical: { letter: string; score: number };
    ai: { letter: string; score: number } | null;
  };
}

export { exampleAiLetter };

const hostOf = (url: string) => new URL(url).host;
const pathOf = (url: string) => new URL(url).pathname;
const shortUrl = (url: string) => hostOf(url) + (pathOf(url) === '/' ? '/' : pathOf(url));

/** A value the example keeps: the page cannot be drawn without it, so its absence throws. */
function kept<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined) throw new Error(`The example keeps no ${what}`);
  return value;
}

/** An access test whose response the example kept in full. */
type KeptTest = AccessTest & {
  raw_status: number;
  word_count: number;
  byte_count: number;
  body_excerpt: string;
};

function keptTest(t: AccessTest): KeptTest {
  const who = t.ua ?? 'the browser';
  kept(t.raw_status, `status for ${who}`);
  kept(t.word_count, `word count for ${who}`);
  kept(t.byte_count, `byte count for ${who}`);
  kept(t.body_excerpt, `body for ${who}`);
  return t as KeptTest;
}

function testOf(d: FixtureDataset, checkId: string, ua: string | null, source?: string): KeptTest {
  const t = d.access_tests.find(
    (a) =>
      a.check_id === checkId &&
      a.ua === ua &&
      (source === undefined || a.source_ip_class === source),
  );
  if (!t) throw new Error(`No access test for ${ua ?? 'the browser'} on ${checkId}`);
  return keptTest(t);
}

function pageOf(d: FixtureDataset, checkId: string, path: string): PageResult {
  const p = d.page_results.find((r) => r.check_id === checkId && pathOf(r.url) === path);
  if (!p) throw new Error(`No page ${path} on ${checkId}`);
  return p;
}

const fixByRank = (fixes: readonly Fix[], siteId: string, rank: number) => {
  const f = fixes.find((x) => x.site_id === siteId && x.rank === rank);
  if (!f) throw new Error(`No fix ranked ${rank}`);
  return f;
};

const fixLine = (f: Fix) => [`Fix ${f.rank}`, f.title, effortText(f)].filter(Boolean).join(' · ');

const headerLines = (t: AccessTest) => t.headers.map((h) => `${h.name}: ${h.value}`);

/** The verdict each crawler state is drawn as, and its words. */
const VERDICT: Record<string, { tone: Tone; text: string }> = {
  allowed: { tone: 'ok', text: 'allowed' },
  allowed_thin: { tone: 'thin', text: 'allowed, thin' },
  challenged_ua: { tone: 'ch', text: 'challenged' },
  blocked_by_ua_rule: { tone: 'bad', text: 'blocked by a rule' },
  disallowed_by_robots: { tone: 'bad', text: 'blocked by robots.txt' },
};
const verdictOf = (v: string) => {
  const found = VERDICT[v];
  if (!found) throw new Error(`No words for the verdict ${v}`);
  return found;
};

function heroStates(d: FixtureDataset, check: Check, later: Check, robots: Change): HeroState[] {
  const product = pageOf(d, check.id, '/products/ridge-2p');
  const home = pageOf(d, check.id, '/');
  const blog = pageOf(d, check.id, '/blog/winter-camping');
  const templates = check.coverage!.templates;
  const pagesOf = (key: string) => templates.find((t) => t.template_key === key)!.pages;
  const thin = testOf(d, check.id, 'OAI-SearchBot');
  const ch = testOf(d, check.id, 'PerplexityBot');
  const bad = testOf(d, later.id, 'Claude-SearchBot');
  const challenger = check.crawlers.find((c) => c.ua === ch.ua)!;
  const challengedOn = challenger.by_template.filter((t) => t.verdict === 'challenged_ua').length;
  const blogReader = check.crawlers.find((c) => c.ua === thin.ua)!;
  const blogStatus = blogReader.by_template.find((t) => t.template_key === blog.template_key);
  const zone = d.accounts[0]!.timezone;
  const sameGroup = robots.cause!.diff!.added.filter(
    (l) => l.startsWith('User-agent: ') && !l.endsWith(bad.ua!),
  );
  const trained = sameGroup
    .map((l) => l.replace(/^User-agent: /, ''))
    .filter((ua) => later.crawlers.find((c) => c.ua === ua)?.scored === false);
  const productWords = product.without_js!;
  const blogWords = blog.without_js!;
  const homeWords = home.without_js!;
  const fixes = d.fixes;
  return [
    {
      key: 'thin',
      tab: COPY.hero.tabs.thin,
      tone: 'thin',
      ua: thin.ua!,
      target: COPY.hero.targets.product,
      page: 'product',
      url: shortUrl(product.url),
      when: dayTime(thin.tested_at),
      rendered: productWords.rendered_words,
      got: thin.word_count,
      raw: [
        { text: `${thin.raw_status} · ${count(thin.byte_count)} bytes` },
        ...headerLines(thin).map((text) => ({ text })),
        { text: '' },
        { text: thin.body_excerpt, hot: true },
      ],
      rawNote: null,
      cause: COPY.hero.cause.thin(thin.ua!, pagesOf(product.template_key)),
      fix: fixLine(fixByRank(fixes, check.site_id, 2)),
      sent: thin.limitations[0]!,
    },
    {
      key: 'ch',
      tab: COPY.hero.tabs.ch,
      tone: 'ch',
      ua: ch.ua!,
      target: COPY.hero.targets.home,
      page: 'home',
      url: shortUrl(home.url),
      when: dayTime(ch.tested_at),
      rendered: homeWords.rendered_words,
      got: ch.word_count,
      raw: [
        { text: `${ch.raw_status} · ${count(ch.byte_count)} bytes` },
        ...ch.headers.map((h) => ({
          text: `${h.name}: ${h.value}`,
          hot: h.name === 'cf-mitigated',
        })),
        { text: '' },
        { text: ch.body_excerpt, hot: true },
      ],
      rawNote: null,
      cause: COPY.hero.cause.ch(challengedOn, ch.limitations[1] ?? null),
      fix: fixLine(fixByRank(fixes, check.site_id, 1)),
      sent: ch.limitations[0]!,
    },
    {
      key: 'bad',
      tab: COPY.hero.tabs.bad,
      tone: 'bad',
      ua: bad.ua!,
      target: COPY.hero.targets.robots,
      page: 'product',
      url: shortUrl(product.url),
      when: dayTime(bad.tested_at),
      rendered: productWords.rendered_words,
      got: 0,
      raw: [
        { text: `robots.txt · ${bad.raw_status} · ${count(bad.byte_count)} bytes` },
        { text: '' },
        ...bad.body_excerpt.split('\n').map((text) => ({
          text,
          hot: robots.cause!.diff!.added.includes(text) && !sameGroup.includes(text),
        })),
      ],
      rawNote: null,
      cause: COPY.hero.cause.bad(dayMonth(robots.cause!.changed_at!, zone), bad.ua!, trained),
      fix: fixLine(fixByRank(fixes, later.site_id, 3)),
      sent: bad.limitations[0]!,
    },
    {
      key: 'ok',
      tab: COPY.hero.tabs.ok,
      tone: 'ok',
      ua: thin.ua!,
      target: COPY.hero.targets.blog,
      page: 'blog',
      url: shortUrl(blog.url),
      when: dayTime(check.tested_at!),
      rendered: blogWords.rendered_words,
      got: blogWords.raw_words,
      raw: null,
      rawNote: COPY.hero.rawNote(blogStatus?.status ?? null, blogWords.raw_words),
      cause: COPY.hero.cause.ok(blogWords.raw_words, blogWords.rendered_words),
      fix: null,
      sent: COPY.hero.blogSent(thin.ua!),
    },
  ];
}

/** "25 Oct, 02:33 UTC". */
const dayTime = dayTimeUtc;

function crawlerRows(d: FixtureDataset, check: Check): CrawlerRow[] {
  return check.crawlers.map((c: CrawlerResult) => {
    const v =
      c.group === 'search_engine' && c.verdict === 'allowed'
        ? { tone: 'ok' as const, text: COPY.crawlers.allowedByRobots }
        : verdictOf(c.verdict);
    const found = d.access_tests.find((a) => a.check_id === check.id && a.ua === c.ua);
    const t = found && keptTest(found);
    return {
      ua: c.ua,
      group: COPY.crawlers.groups[c.group] + (c.scored ? '' : COPY.crawlers.notScored),
      tone: v.tone,
      verdict: v.text,
      cause: COPY.crawlers.cause(c.verdict, c.cause),
      evidence: t
        ? {
            page: shortUrl(t.page_url),
            status: t.raw_status,
            text: `${count(t.word_count)} ${plural(t.word_count, 'word', 'words')} · ${count(t.byte_count)} bytes`,
            headers: headerLines(t),
            sentAs: t.identity_sent,
            tested: `${testedAt(t.tested_at)} · ${t.evidence_class}`,
            body: t.body_excerpt,
            limit: t.limitations[0] ?? null,
          }
        : null,
    };
  });
}

const stateOf = (state: string) => kept(COPY.grade.states[state], `words for the state ${state}`);

function templateRows(d: FixtureDataset, check: Check): TemplateRow[] {
  const pages = d.page_results.filter((p) => p.check_id === check.id);
  return check.coverage!.templates.map((t) => {
    const mine = pages.filter((p) => p.template_key === t.template_key);
    const read = mine.filter((p) => p.without_js);
    const state = read[0]?.without_js?.state;
    if (!state) throw new Error(`No page of ${t.label} was read without JavaScript`);
    const s = stateOf(state);
    return {
      label: t.label,
      pages: t.pages,
      tone: s.tone,
      state: s.text,
      examples: read.map((p) => ({
        path: pathOf(p.url),
        raw: p.without_js!.raw_words,
        rendered: p.without_js!.rendered_words,
        share: p.without_js!.text_share,
        tone: stateOf(p.without_js!.state).tone,
      })),
      jsOnly: mine.filter((p) => p.js_only).map((p) => pathOf(p.url)),
    };
  });
}

function auditLog(d: FixtureDataset, check: Check, ai: { letter: string; score: number } | null) {
  const at = (ts: string) => sinceStart(check, ts);
  const robots = testOf(d, check.id, 'Googlebot');
  const allowed = d.access_tests
    .filter((a) => a.check_id === check.id && a.page_url.endsWith('/robots.txt'))
    .map((a) => a.ua!);
  const tested = ['GPTBot', 'PerplexityBot', 'OAI-SearchBot', 'Claude-SearchBot'].map((ua) =>
    testOf(d, check.id, ua),
  );
  const render = testOf(d, check.id, null, 'browser_rendering');
  const total = at(check.finished_at!);
  const queued = Date.parse(check.started_at!) - Date.parse(check.queued_at);
  const opened = d.fixes.filter((f) => f.first_seen_check_id === check.id).length;
  const cov = check.coverage!;
  const lines: LogLine[] = [
    { at: 0, time: clock(0), what: 'start', text: COPY.log.started(duration(queued)), tone: null },
    {
      at: at(robots.tested_at),
      time: clock(at(robots.tested_at)),
      what: 'robots.txt',
      text: `${robots.raw_status} · ${allowed.join(', ')} allowed`,
      tone: 'ok',
    },
    {
      at: null,
      time: '···',
      what: 'crawl',
      text: COPY.log.crawl(cov.pages_crawled, cov.templates.length, cov.pages_sampled),
      tone: null,
    },
    ...tested.map((t) => ({
      at: at(t.tested_at),
      time: clock(at(t.tested_at)),
      what: t.ua!,
      text:
        t.raw_status === 200
          ? `${t.raw_status} · ${count(t.word_count)} words`
          : t.headers.some((h) => h.name === 'cf-mitigated')
            ? `${t.raw_status} · cf-mitigated: ${t.headers.find((h) => h.name === 'cf-mitigated')!.value}`
            : `${t.raw_status} · ${t.body_excerpt}`,
      tone: verdictOf(t.verdict).tone,
    })),
    {
      at: at(render.tested_at),
      time: clock(at(render.tested_at)),
      what: 'browser',
      text: `rendered ${pathOf(render.page_url)} · ${count(render.word_count)} words`,
      tone: null,
    },
    {
      at: total,
      time: clock(total),
      what: 'graded',
      text: COPY.log.graded(
        `${technicalOf(check).letter} ${technicalOf(check).score}`,
        ai && `${ai.letter} ${ai.score}`,
        opened,
      ),
      tone: 'acc',
    },
  ];
  const firstTest = Math.min(...tested.map((t) => at(t.tested_at)));
  return {
    total: duration(total),
    totalMs: total,
    pages: cov.pages_crawled,
    cta: COPY.log.cta(GATES.free.pagesPerCheck, GATES.free.fixesVisible as number),
    lines,
    crawlFrom: at(robots.tested_at),
    crawlTo: firstTest,
  };
}

/** The re-check the example keeps: a fix marked done, the check that measured it, what it saw. */
function recheckOf(d: FixtureDataset, siteId: string): ProductView['recheck'] {
  const zone = d.accounts[0]!.timezone;
  for (const done of d.fix_events.filter((e) => e.kind === 'marked_done')) {
    const fix = d.fixes.find((f) => f.id === done.fix_id && f.site_id === siteId);
    const outcome = d.fix_events.find(
      (e) => e.fix_id === done.fix_id && (e.kind === 'reopened' || e.kind === 'verified'),
    );
    if (!fix || !outcome || !('check_id' in outcome) || !outcome.check_id) continue;
    const words = fix.before_after.find((m) => m.measure === 'words_without_js');
    return {
      fix: fix.number,
      title: fix.title,
      done: weekdayTimeZoned(done.at, zone),
      rechecked: weekdayTimeZoned(outcome.at, zone),
      before: words
        ? COPY.recheck.words(Number(words.today))
        : COPY.recheck.pages(fix.affected_pages),
      after: outcome.kind === 'verified' ? COPY.recheck.verified : COPY.recheck.reopened,
    };
  }
  return null;
}

/**
 * A check's Technical SEO letter: the engine's scale (`letterFor`, pinned to `scoreToLetter`) over the
 * stored score, so a letter stored beside it cannot reach the page. Grade versions 2.0.0 to 2.3.0 grade
 * Technical SEO alike (engine build/grade-versions.ts: the switches touch Readable and the AI letter).
 */
export function technicalOf(check: Pick<Check, 'technical_seo'>) {
  const score = technicalSeoShown(check.technical_seo)?.score;
  if (score === null || score === undefined)
    throw new Error('The example check has no Technical SEO score');
  return { letter: letterFor(score), score: wholeScore(score) };
}

/** The AI letter a check shows at 2.3.0, or null where it withholds one. */
const letterOrNull = (stored: AiReadability | null) =>
  stored && !stored.withheld ? exampleAiLetter(stored) : null;

/**
 * Chapter 07's example agency: the challenged-site fixture's client sites, each with its latest
 * graded check, and the report the first client is sent for its week. Null while the switch hides
 * client reports (`agency_white_label`), which this chapter is about.
 */
function agencyOf(features: Features, on: SprintPublic): ProductView['agency'] {
  const tag = taggedWith(features);
  if (tag({ text: '', capabilities: ['client_reports'] }).hidden) return null;
  const brand = tag({ text: '', capabilities: ['client_report_page'] });
  const d = fixture('challenged-site');
  const account = d.accounts.find((a) => a.branding);
  if (!account?.branding) throw new Error('The example agency keeps no branding');
  const clients = d.sites.filter((s) => s.account_id === account.id && s.client_report);
  const latest = (siteId: string) => {
    const graded = d.checks
      .filter((c) => c.site_id === siteId && seoOf(c) !== null && c.tested_at)
      .sort((a, b) => b.tested_at!.localeCompare(a.tested_at!));
    if (!graded[0]) throw new Error(`No graded check for ${siteId}`);
    return graded[0];
  };
  const rows = clients.map((site) => {
    const check = latest(site.id);
    const report = site.client_report!;
    const opened = d.changes.filter((c) => c.check_id === check.id && c.kind === 'opened').length;
    const ai = features.ai_letter ? letterOrNull(check.ai_readability) : null;
    return {
      host: site.host,
      client: site.client_name ?? site.host,
      technical: technicalOf(check),
      ai: ai && { letter: ai.letter, score: ai.score },
      aiNote: ai ? null : check.status === 'partial' ? COPY.agency.partial : null,
      since: opened ? COPY.agency.opened(opened) : COPY.agency.noChange,
      sinceTone: opened ? ('thin' as const) : null,
      report: COPY.agency.cadence(report.cadence, SHORT_DAYS[report.iso_weekday - 1]!),
    };
  });
  const first = clients[0]!;
  const sent = d.reports
    .filter((r) => r.site_id === first.id && r.kind === 'client_report' && r.scheduled_for)
    .sort((a, b) => b.scheduled_for!.localeCompare(a.scheduled_for!))[0];
  if (!sent) throw new Error(`No client report for ${first.host}`);
  const covered = findCheck(d, sent.covers_check_ids[0]!);
  const zone = first.client_report!.timezone;
  const change = d.changes.find((c) => c.check_id === covered.id && c.kind === 'opened');
  const scored = covered.crawlers.filter((c) => c.scored);
  const blocked = scored.filter((c) => c.verdict === 'edge_blocks_automation').length;
  return {
    lead: COPY.agency[on.today && on.proofReports ? 'leadToday' : 'lead'](
      GATES.agency.sites,
      numberWord(GATES.agency.seats),
      usd(AGENCY_MONTHLY),
    ),
    clients: COPY.agency.clients(clients.length, account.limits.sites),
    brandMark: brand.coming ? comingLabel(features) : null,
    rows,
    report: {
      head: COPY.agency.reportHead(first.client_name ?? first.host, rows[0]!.report),
      client: first.client_name ?? first.host,
      host: first.host,
      week: COPY.agency.week(dayDate(sent.scheduled_for!, zone), account.branding.agency_name),
      opened: change
        ? {
            text: change.summary,
            detected: COPY.agency.detected(
              weekdayTime(change.detected_at, zone),
              change.pages_affected,
            ),
          }
        : null,
      withheld: covered.ai_readability?.withheld
        ? COPY.agency.withheldWhy(blocked, scored.length)
        : null,
    },
  };
}

const SHORT_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const SCHEDULE_DAYS = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
];

function watchOf(
  d: FixtureDataset,
  check: Check,
  robots: Change,
  features: Features,
  on: SprintPublic,
): ProductView['watch'] {
  const site = d.sites.find((s) => s.id === check.site_id)!;
  const zone = d.accounts[0]!.timezone;
  const sched = kept(site.schedule, 'schedule');
  const rules = d.alert_rules.filter(
    (r) => r.account_id === d.accounts[0]!.id && r.site_id === null,
  );
  const soon = comingLabel(features);
  const slackRule = rules.some((r) => r.channels.includes('slack'));
  const watched = on.dailyWatch && on.incidents;
  return {
    ...(watched ? { lead: COPY.chapters.watched.leadWatched } : {}),
    schedule: COPY.watch.schedule(
      sched.cadence,
      SCHEDULE_DAYS[kept(sched.iso_weekday, 'weekday') - 1]!,
      String(kept(sched.hour_local, 'hour')).padStart(2, '0'),
    ),
    rules: rules.map((r) => ({
      text: ALERT_LABELS[r.kind](r.threshold_points),
      on: r.enabled && !ruleSoon(r.kind, features),
      mark: ruleSoon(r.kind, features) ? soon : null,
    })),
    slack: features.slack ? { on: slackRule, mark: isSoon(features, 'slack') ? soon : null } : null,
    email: {
      // Watched, a robots.txt change is found by the hourly read, not by the weekly check.
      from: watched
        ? exampleAlertTime(robots, zone)
        : `${weekdayTimeZoned(robots.notified!.sent_at, zone)}`,
      subject: robots.summary,
      cause: COPY.watch.cause(
        weekdayTimeZoned(robots.cause!.changed_at!, zone),
        robots.pages_affected,
        check.trigger,
      ),
      ...(on.incidents ? { parts: exampleAlertParts(robots, site.host, zone) } : {}),
      added: robots.cause!.diff!.added,
    },
  };
}

/** Pricing's feature table, which this page's plan table reads the sprint's features from. */
const pricingTable = (features: Features, on: SprintPublic) =>
  compareGroups('month', { pro: '', agency: '' }, features.pages_2000, on);

/**
 * The plans whose alerts also go to a webhook, by Pricing's own row: none until incidents, whose
 * messages a webhook carries, are on, nor while the row is marked coming or hidden.
 */
function webhookTiers(features: Features, on: SprintPublic): Set<string> {
  const row = pricingTable(features, on)
    .flatMap((g) => g.rows)
    .find((r) => r.capabilities.includes('webhooks'));
  if (!on.incidents || !row) return new Set();
  const { hidden, coming } = taggedWith(features)(row);
  if (hidden || coming) return new Set();
  return new Set((['free', 'pro', 'agency'] as const).filter((tier) => row.cells[tier] !== null));
}

/**
 * The rows the sprint's features add to Pricing's feature table, read from it, so the two tables
 * cannot disagree. Each stands after this table's row for its group.
 */
function sprintRows(group: string, features: Features, on: SprintPublic) {
  const tag = taggedWith(features);
  const rowsWith = (s: SprintPublic) =>
    pricingTable(features, s).find((g) => g.name === group)!.rows;
  const without = new Set(rowsWith(NO_SPRINT).map((r) => r.text));
  return rowsWith(on)
    .filter((r) => !without.has(r.text))
    .map(({ cells, ...label }) => {
      const t = tag(label);
      return {
        label: t.text,
        cells: (['free', 'pro', 'agency'] as const).map((tier) => ({
          text: cells[tier] === true ? COPY.plans.yes : (cells[tier] ?? COPY.plans.none),
          mark: t.coming && cells[tier] !== null ? comingLabel(features) : null,
        })),
        hidden: t.hidden,
      };
    });
}

function plansOf(flags: PricingFlags, features: Features, on: SprintPublic): ProductView['plans'] {
  const tag = taggedWith(features);
  const mark = (capabilities: Parameters<typeof tag>[0]['capabilities']) => {
    const t = tag({ text: '', capabilities });
    return t.hidden ? 'hidden' : t.coming ? comingLabel(features) : null;
  };
  const { free, pro, agency } = GATES;
  const dash = COPY.plans.none;
  const n = (v: number) => count(v);
  const renders = mark(['renders']);
  const staging = mark(['staging']);
  const brand = mark(['client_report_page']);
  const slack = mark(['slack_alerts']);
  // Named beside Slack only while Slack has no mark, which would be read as the webhook's too.
  const webhooks = slack === null ? webhookTiers(features, on) : new Set<string>();
  const rows: { label: string; cells: PlanCell[]; hidden?: boolean }[] = [
    {
      label: COPY.plans.rows.price,
      cells: [
        { text: usd(0), mark: null },
        { text: `${usd(PRO_MONTHLY)} ${COPY.plans.month}`, mark: null },
        { text: `${usd(AGENCY_MONTHLY)} ${COPY.plans.month}`, mark: null },
      ],
    },
    {
      label: COPY.plans.rows.sites,
      cells: [
        { text: n(free.sites), mark: null },
        { text: n(pro.sites), mark: null },
        { text: COPY.plans.clientSites(agency.sites), mark: null },
      ],
    },
    {
      label: COPY.plans.rows.pages,
      cells: [
        { text: COPY.plans.upTo(free.pagesPerCheck), mark: null },
        { text: COPY.plans.upTo(pro.pagesPerCheck), mark: null },
        { text: COPY.plans.upToASite(agency.pagesPerCheck), mark: null },
      ],
    },
    {
      label: COPY.plans.rows.checks,
      cells: [free, pro, agency].map((g) => ({
        text: kept(COPY.plans.schedule[g.schedule], `words for ${g.schedule}`),
        mark: null,
      })),
    },
    ...sprintRows('Sites and checks', features, on),
    {
      label: COPY.plans.rows.fixes,
      cells: [free, pro, agency].map((g) => ({
        text:
          g.fixesVisible === 'all' ? COPY.plans.everyFix : COPY.plans.fixesPerAudit(g.fixesVisible),
        mark: null,
      })),
    },
    {
      label: COPY.plans.rows.proofs,
      cells: [free, pro, agency].map((g) => ({
        text: g.fixProofs === 'all' ? COPY.plans.everyOne : COPY.plans.proofsShown(g.fixProofs),
        mark: null,
      })),
    },
    {
      label: COPY.plans.rows.alerts,
      cells: (['free', 'pro', 'agency'] as const).map((tier) => ({
        text:
          GATES[tier].slack && slack !== 'hidden'
            ? COPY.plans[webhooks.has(tier) ? 'emailSlackWebhook' : 'emailSlack']
            : COPY.plans.emailFirstSite,
        mark: GATES[tier].slack ? (slack === 'hidden' ? null : slack) : null,
      })),
    },
    ...sprintRows('Alerts and reports', features, on),
    {
      label: COPY.plans.rows.competitors,
      cells: [free, pro, agency].map((g) => ({
        text: g.competitorsPerSite ? COPY.plans.perSite(g.competitorsPerSite) : dash,
        mark: null,
      })),
      hidden: !features.competitors,
    },
    {
      label: COPY.plans.rows.export,
      cells: [free, pro, agency].map((g) => ({
        text: g.exports ? COPY.plans.exports : dash,
        mark: null,
      })),
    },
    {
      label: COPY.plans.rows.staging,
      cells: [free, pro, agency].map((g) => ({
        text: g.stagingAndDeployHooks ? COPY.plans.yes : dash,
        mark: g.stagingAndDeployHooks ? (staging === 'hidden' ? null : staging) : null,
      })),
      hidden: staging === 'hidden',
    },
    {
      label: COPY.plans.rows.renders,
      cells: [free, pro, agency].map((g) => ({
        text: g.fullRendersPerMonth ? COPY.plans.aMonth(g.fullRendersPerMonth) : dash,
        mark: g.fullRendersPerMonth ? (renders === 'hidden' ? null : renders) : null,
      })),
      hidden: renders === 'hidden',
    },
    {
      label: COPY.plans.rows.seats,
      cells: [
        { text: n(free.seats), mark: null },
        { text: n(pro.seats), mark: null },
        { text: COPY.plans.seatsBeyond(agency.seats, usd(EXTRA_SEAT)), mark: null },
      ],
    },
    {
      label: COPY.plans.rows.reports,
      cells: [free, pro, agency].map((g) => ({
        text: g.agencyBranding ? COPY.plans.clientReports : dash,
        mark: null,
      })),
    },
    {
      label: COPY.plans.rows.brand,
      cells: [free, pro, agency].map((g) => ({
        text: g.agencyBranding ? COPY.plans.yes : dash,
        mark: g.agencyBranding ? (brand === 'hidden' ? null : brand) : null,
      })),
      hidden: brand === 'hidden',
    },
  ];
  return {
    head: [
      { name: 'Free', price: usd(0) },
      { name: 'Pro', price: usd(PRO_MONTHLY) },
      { name: 'Agency', price: usd(AGENCY_MONTHLY) },
    ],
    rows: rows.filter((r) => !r.hidden).map(({ label, cells }) => ({ label, cells })),
    trialLengthDays: TRIAL_DAYS,
    actions: pricingView({ kind: 'signed_out' }, 'month', new Date(), flags, features).plans.map(
      (p) => p.action,
    ),
  };
}

/** The flags the page reads at build time: the plan buttons follow /pricing's. */
export type ProductFlags = PricingFlags;

/**
 * The promises under the alerts; the third and the fourth as the sprint's features have them. The
 * wait before the second read is the incidents' own.
 */
const promisesOf = (on: SprintPublic) => {
  const [parts, finishes, complete, confirmed] = COPY.promises;
  return [
    parts!,
    finishes!,
    on.dailyWatch ? COPY.promisesWatched.unchecked : complete!,
    on.incidents ? COPY.promisesWatched.confirmed(CONFIRM_READ_DELAY_MS / 60_000) : confirmed!,
  ];
};

/** `on`: the sprint features on for everyone, read by the page (`sprintPublic()`); none by default. */
export function productView(
  flags: ProductFlags,
  features: Features = ALL_SHOWN,
  on: SprintPublic = NO_SPRINT,
): ProductView {
  const d = fixture('bad-site');
  const check = findCheck(d, CHECKS.badFirstAudit);
  const site = d.sites.find((s) => s.id === check.site_id)!;
  const robots = exampleRobotsChange(d, site.id);
  const later = findCheck(d, robots.check_id!);
  const soon = comingLabel(features);
  const ai = exampleAiLetter(check.ai_readability!);
  // One reading of each grade, for the grade chapter and the closing block (note 101).
  const technical = technicalOf(check);
  const shownAi = features.ai_letter ? ai : null;
  const parts = check.ai_readability!.withheld ? null : check.ai_readability!.components;
  const fix1 = fixByRank(d.fixes, site.id, 1);
  const packet = kept(fix1.packet, 'packet for fix 1');
  const [, ...context] = packet.context;
  const opened = d.fixes.filter((f) => f.first_seen_check_id === check.id).length;
  const products = '/products/{slug}';
  const content = check.content!.checks;
  return {
    title: COPY.title,
    description: COPY.description,
    example: {
      host: site.host,
      date: `${dayMonth(check.tested_at!, 'UTC')} ${new Date(check.tested_at!).getUTCFullYear()}`,
      label: COPY.exampleAudit,
    },
    hero: {
      h1: {
        rendered: pageOf(d, check.id, '/products/ridge-2p').without_js!.rendered_words,
        got: testOf(d, check.id, 'OAI-SearchBot').word_count,
      },
      sub: COPY.hero.sub,
      states: heroStates(d, check, later, robots),
      nojsMark: isSoon(features, 'nojs') ? soon : null,
    },
    crawlers: crawlerRows(d, check),
    grade: {
      technical,
      ai: shownAi,
      aiMark: isSoon(features, 'ai_letter') ? soon : null,
      parts: (['access', 'readable', 'signals'] as const).map((key) => ({
        key,
        name: capitalise(key),
        what: COPY.grade.parts[key],
        score: parts![key].score!,
        max: parts![key].max,
      })),
      quotable: content
        .filter((c) => Object.hasOwn(COPY.grade.quotable, c.check))
        .flatMap((c) =>
          c.by_template
            .filter((t) => t.template_key === products)
            .map((t) => ({
              text: COPY.grade.quotable[c.check as keyof typeof COPY.grade.quotable],
              passing: t.passing,
              total: t.total,
            })),
        ),
      templates: features.nojs ? templateRows(d, check) : [],
      siteShare: percent(check.without_js!.site_text_share!),
      sampled: check.coverage!.pages_sampled,
    },
    fix: {
      rank: fix1.rank!,
      of: opened,
      title: fix1.title,
      section: COPY.fix.sections[fix1.section] ?? fix1.section,
      pages: fix1.affected_pages,
      effort: effortText(fix1),
      packet: [
        // The context's first line names the site and the audit, which the frame's head shows.
        { head: COPY.fix.packet.context, lines: context },
        { head: COPY.fix.packet.change, lines: packet.change },
        {
          head: COPY.fix.packet.verify,
          lines: [
            kept(packet.verify, 'verify step').command,
            `→ expect ${kept(packet.verify, 'verify step').expect}`,
          ],
        },
      ],
    },
    recheck: recheckOf(d, site.id),
    watch: watchOf(d, later, robots, features, on),
    ...(on.incidents ? { watching: COPY.compareWatching } : {}),
    promises: promisesOf(on)
      .map(taggedWith(features))
      .filter((p) => !p.hidden)
      .map((p) => {
        const [head, text] = p.text.split('|');
        return { head: head!, text: text!, mark: p.coming ? soon : null };
      }),
    log: auditLog(d, check, features.ai_letter ? ai : null),
    agency: agencyOf(features, on),
    aiShown: features.ai_letter,
    plans: plansOf(flags, features, on),
    footerComing: footerComing(features),
    faq: COPY.faq(
      TRIAL_DAYS,
      GATES.pro.pagesPerCheck,
      GATES.free.fixesVisible as number,
      TRIAL_REMINDER_DAYS_BEFORE_END,
    ),
    closing: { technical, ai: shownAi && { letter: shownAi.letter, score: shownAi.score } },
  };
}
