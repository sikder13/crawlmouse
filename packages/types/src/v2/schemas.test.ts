/**
 * The rules that live inside one record.
 *
 * Every rule is an entry in rules.ts, and a test below walks every schema the index exports and fails
 * on anything else that could report a problem of its own (see the comment on `checksNotFromRules`).
 * Every rule needs a case, and every two-way rule ("X exactly when Y") cases whose issues report both
 * directions. A case starts from a record that parses (taken from a fixture), breaks the rule, and
 * asserts the parse fails with exactly one issue, from that rule. Rules with several branches have a
 * case per branch; that is checked by the one-sided weakening sweep cited in the pull request, not by
 * a test here. Reusing an existing rule for a new condition is not caught here either.
 *
 * The byte budgets of crawled text, the caps on arrays and strings, and the numeric bounds are pinned
 * in tables at the bottom, and sweeps require the tables to name exactly what the schemas declare.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  AccessTestSchema,
  DeclarationFetchSchema,
  RobotsEvidenceSchema,
  StackSignalsSchema,
  PageTitleSchema,
  AccountSchema,
  AgencyBrandingSchema,
  AiReadabilitySchema,
  AlertRuleSchema,
  ChangeSchema,
  CheckSchema,
  JobProgressSchema,
  CoverageSchema,
  CRAWLED_TEXT_BUDGETS,
  crawledText,
  CrawlerRegistryEntrySchema,
  CrawlerResultSchema,
  ContentSummarySchema,
  EffectSchema,
  ENTITIES,
  FindingSchema,
  FixEventSchema,
  FixSchema,
  FixtureDatasetSchema,
  LAST_STATE_FOR_STATUS,
  PageGoneSchema,
  PageResultSchema,
  ReportSchema,
  seoCrawlRefused,
  SiteSchema,
  technicalSeoShown,
  TechnicalSeoSchema,
  TimestampSchema,
  UsageEventSchema,
  WithheldReasonSchema,
  RULE_CHECKS,
  RULES,
  UNMEASURED_VERDICTS,
  isRefusalStop,
  rules,
  readStopReason,
  type FixtureDataset,
  type RuleId,
} from './index.js';
import * as contract from './index.js';
import { maxLength, nodes, schemaFormat, schemaType } from './introspect.js';

const load = (name: string): FixtureDataset =>
  FixtureDatasetSchema.parse(
    JSON.parse(
      readFileSync(
        new URL(`../../../../apps/web/lib/fixtures/v2/${name}.json`, import.meta.url),
        'utf8',
      ),
    ),
  );
const bad = load('bad-site');
const clean = load('clean-site');
const challenged = load('challenged-site');
const copy = <T>(v: T): T => structuredClone(v);

const check = (data: FixtureDataset, status: string, nth = 0) =>
  copy(data.checks.filter((c) => c.status === status)[nth]!);
const finished = () => check(bad, 'finished');
const queued = () => check(bad, 'queued');
const running = () => check(clean, 'running');
const partial = () => check(challenged, 'partial', 1);
const withheldAi = () => partial().ai_readability;
const fixNumbered = (data: FixtureDataset, status: string) =>
  copy(data.fixes.find((f) => f.status === status)!);
const changeOf = (data: FixtureDataset, kind: string) =>
  copy(data.changes.find((c) => c.kind === kind)!);
const pageWith = (fields: Record<string, unknown>) => ({
  ...copy(bad.page_results[0]!),
  ...fields,
});
/** A packet's own body, as a further entry of `packets` would carry it. */
const bodyOf = (p: NonNullable<FixtureDataset['fixes'][number]['packet']>) => ({
  framework: p.framework,
  context: p.context,
  change: p.change,
  keep: p.keep,
  verify: p.verify,
});
const hop = (status: number) => ({
  from: 'https://example-outfitter.com/a',
  status,
  location: 'https://example-outfitter.com/b',
});
const northwind = () => copy(challenged.accounts.find((a) => a.state === 'past_due')!);
const kestrel = () => copy(challenged.accounts.find((a) => a.state === 'agency_trial')!);
const report = (data: FixtureDataset, pick: (r: FixtureDataset['reports'][number]) => boolean) =>
  copy(data.reports.find(pick)!);
const rule = (data: FixtureDataset, kind: string) =>
  copy(data.alert_rules.find((r) => r.kind === kind)!);
const registryEntry = () => ({
  token: 'GPTBot',
  group: 'ai_training',
  scored: false,
  operator: 'OpenAI',
  purpose: 'Collects pages for OpenAI model training.',
  robots_token: 'GPTBot',
  ua_string:
    'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; GPTBot/1.4; +https://openai.com/gptbot',
  verification_method: ['ip_list'],
  ip_list_url: 'https://openai.com/gptbot.json',
  testable: true,
  needs_owner_logs: true,
  source_url: 'https://developers.openai.com/api/docs/bots',
  source_notes: [],
  as_of: '2026-10-27',
  cloudflare_categories: ['training'],
  cloudflare_as_of: '2026-11-03',
});

/** bad-site's access rows: GPTBot blocked on the homepage (its witness the canary), and the control. */
const blockedRow = () => copy(bad.access_tests.find((t) => t.verdict === 'blocked_by_ua_rule')!);
const controlRow = () => copy(bad.access_tests.find((t) => t.identity_role === 'control')!);
const servedRow = () => copy(bad.access_tests.find((t) => t.verdict === 'allowed_thin')!);
const otherEgressRow = () =>
  copy(bad.access_tests.find((t) => t.source_ip_class === 'other_egress')!);
const ownerLogRow = () =>
  copy(challenged.access_tests.find((t) => t.evidence_class === 'observed')!);
const answered = () => ({
  origin: 'https://example-outfitter.com',
  path: '/llms.txt',
  state: 'answered',
  status: 200,
  media_type: 'text/plain',
  bytes: 10,
  bytes_complete: true,
  not_requested: null,
  from_cache: false,
});
const unanswered = (state: 'no_response' | 'not_requested') => ({
  ...answered(),
  state,
  status: null,
  media_type: null,
  bytes: null,
  bytes_complete: null,
  not_requested: state === 'not_requested' ? 'budget' : null,
});

interface RuleCase {
  rule: RuleId;
  /** Which direction or branch of the rule this case breaks. */
  breaks: string;
  schema: z.ZodType;
  input: () => unknown;
}

const robotsEvidence = () => ({
  origin: 'https://a.test',
  identity_sent: 'Crawlmouse/2.0',
  state: 'rules',
  why: null,
  status: 200,
  final_url: 'https://a.test/robots.txt',
  fetched_at: '2026-11-05T10:00:00Z',
  from_cache: false,
  crawl_delay_s: null,
  body_excerpt: 'User-agent: *',
  body: 'User-agent: *',
  body_complete: true,
});

/**
 * An AI letter from Access, Readable and Signals (CTO notes 058 and 061): 37.2 + 30 + 10 = 77.2 of 80,
 * × 100 / 80 = 96.5; Quotable shown, unscored.
 */
const threePartLetter = () => ({
  withheld: false as const,
  withheld_reasons: [],
  total: 96.5,
  grade: 'A',
  components: {
    access: { score: 37.2, max: 40, heuristic: false, range: null },
    readable: { score: 30, max: 30, heuristic: false, range: null },
    quotable: { score: null, max: 20, heuristic: true, range: { min: 0, max: 20 } },
    signals: { score: 10, max: 10, heuristic: false, range: null },
  },
  access_range: null,
  scored_from_fewer_crawlers: null,
  total_from: { access: 40 as const, readable: 30 as const, signals: 10 as const },
});

/** The same letter withheld for Readable, a range under its floor. */
const threePartWithheld = () => {
  const g = threePartLetter();
  return {
    ...g,
    withheld: true as const,
    withheld_reasons: ['readable_unmeasured'],
    total: null,
    grade: null,
    components: {
      ...g.components,
      readable: { score: null, max: 30, heuristic: false, range: { min: 10.64, max: 24.27 } },
    },
  };
};

const CASES: RuleCase[] = [
  // ── Account ──────────────────────────────────────────────────────────────────────────────────
  {
    rule: 'billing_period',
    breaks: 'a three-month period',
    schema: AccountSchema,
    input: () => ({ ...northwind(), billing_period_months: 3 }),
  },
  {
    rule: 'history_current',
    breaks: 'state moved without a history entry',
    schema: AccountSchema,
    input: () => ({ ...copy(bad.accounts[0]!), state: 'pro', trial_ends_at: null }),
  },
  {
    rule: 'history_forward',
    breaks: 'two entries at the same instant',
    schema: AccountSchema,
    input: () => {
      const a = northwind();
      a.state_history[1]!.since = a.state_history[0]!.since;
      return a;
    },
  },
  {
    rule: 'trial_ends',
    breaks: 'a trial end outside a trial',
    schema: AccountSchema,
    input: () => ({ ...northwind(), trial_ends_at: '2026-11-08T02:41:00Z' }),
  },
  {
    rule: 'trial_ends',
    breaks: 'a trial with no end',
    schema: AccountSchema,
    input: () => ({ ...copy(bad.accounts[0]!), trial_ends_at: null }),
  },
  {
    rule: 'time_zone',
    breaks: 'an unknown zone of the right shape',
    schema: AccountSchema,
    input: () => ({ ...copy(bad.accounts[0]!), timezone: 'Mars/Olympus_Mons' }),
  },
  {
    rule: 'time_zone',
    breaks: 'an offset, which is not a zone',
    schema: AccountSchema,
    input: () => ({ ...copy(bad.accounts[0]!), timezone: '+05:00' }),
  },
  {
    rule: 'time_zone',
    breaks: 'a lowercase spelling the runtime would accept',
    schema: AccountSchema,
    input: () => ({ ...copy(bad.accounts[0]!), timezone: 'america/new_york' }),
  },
  {
    rule: 'trial_consent',
    breaks: 'an Agency trial with no consent',
    schema: AccountSchema,
    input: () => ({ ...northwind(), agency_trial_consent: null }),
  },
  {
    rule: 'trial_consent',
    breaks: 'consent on an account that never had an Agency trial',
    schema: AccountSchema,
    input: () => ({
      ...copy(bad.accounts[0]!),
      agency_trial_consent: { recorded_at: '2026-10-25T02:40:00Z' },
    }),
  },
  // ── AgencyBranding ──────────────────────────────────────────────────────────────────────────
  {
    rule: 'branding_dns',
    breaks: 'a domain without DNS status',
    schema: AgencyBrandingSchema,
    input: () => ({ ...northwind().branding!, dns: null }),
  },
  {
    rule: 'branding_dns',
    breaks: 'DNS status without a domain',
    schema: AgencyBrandingSchema,
    input: () => ({
      ...kestrel().branding!,
      dns: { txt_found: false, cname_found: false, certificate_issued_at: null },
    }),
  },
  {
    rule: 'branding_email_auth',
    breaks: 'a sender without email checks',
    schema: AgencyBrandingSchema,
    input: () => ({ ...northwind().branding!, email_auth: null }),
  },
  {
    rule: 'branding_email_auth',
    breaks: 'email checks without a sender',
    schema: AgencyBrandingSchema,
    input: () => ({
      ...kestrel().branding!,
      email_auth: { spf_passes: false, dkim_passes: false, dmarc_policy: null },
    }),
  },
  {
    rule: 'branding_postal',
    breaks: 'a sender with no postal address',
    schema: AgencyBrandingSchema,
    input: () => ({ ...northwind().branding!, postal_address: null }),
  },
  // ── Crawled text (every budget is also pinned in CRAWLED_BUDGETS below) ──────────────────────
  {
    rule: 'crawled_text_budget',
    breaks: '1,001 "é": 1,001 characters, 2,002 bytes, over a 2,000-byte budget',
    schema: AccessTestSchema,
    input: () => ({ ...copy(bad.access_tests[0]!), body_excerpt: 'é'.repeat(1001) }),
  },
  {
    rule: 'crawled_text_surrogate',
    breaks: 'a high surrogate with no low half, which UTF-8 cannot encode',
    schema: AccessTestSchema,
    input: () => ({ ...copy(bad.access_tests[0]!), body_excerpt: 'a\ud800b' }),
  },
  {
    rule: 'crawled_text_surrogate',
    breaks: 'a low surrogate with no high half',
    schema: AccessTestSchema,
    input: () => ({ ...copy(bad.access_tests[0]!), body_excerpt: 'a\udc00b' }),
  },
  {
    rule: 'crawled_text_surrogate',
    breaks: 'a pair in the wrong order, low then high',
    schema: AccessTestSchema,
    input: () => ({ ...copy(bad.access_tests[0]!), body_excerpt: 'a\udc00\ud800b' }),
  },
  // ── CrawlerRegistryEntry ────────────────────────────────────────────────────────────────────
  {
    rule: 'verification_alone',
    breaks: 'none_published listed with a method',
    schema: CrawlerRegistryEntrySchema,
    input: () => ({ ...registryEntry(), verification_method: ['ip_list', 'none_published'] }),
  },
  {
    rule: 'verification_unique',
    breaks: 'a method listed twice',
    schema: CrawlerRegistryEntrySchema,
    input: () => ({ ...registryEntry(), verification_method: ['ip_list', 'ip_list'] }),
  },
  {
    rule: 'ip_list_url',
    breaks: 'an IP list without its URL',
    schema: CrawlerRegistryEntrySchema,
    input: () => ({ ...registryEntry(), ip_list_url: null }),
  },
  {
    rule: 'ip_list_url',
    breaks: 'a URL with no IP list method',
    schema: CrawlerRegistryEntrySchema,
    input: () => ({ ...registryEntry(), verification_method: ['reverse_dns'] }),
  },
  {
    rule: 'cloudflare_unique',
    breaks: 'a Cloudflare category listed twice',
    schema: CrawlerRegistryEntrySchema,
    input: () => ({ ...registryEntry(), cloudflare_categories: ['training', 'training'] }),
  },
  // ── Fix ─────────────────────────────────────────────────────────────────────────────────────
  {
    rule: 'effect_pending',
    breaks: 'not estimated, and waiting on nothing',
    schema: EffectSchema,
    input: () => ({ ...fixNumbered(bad, 'open').effect, ai_readability: null }),
  },
  {
    rule: 'effect_pending',
    breaks: 'estimated, and also waiting on other fixes',
    schema: EffectSchema,
    input: () => ({
      ...fixNumbered(bad, 'open').effect,
      ai_readability_pending_on: ['0f1e000000000001'],
    }),
  },
  {
    rule: 'effect_pending',
    breaks: 'estimated, and also waiting on a reason',
    schema: EffectSchema,
    input: () => ({
      ...fixNumbered(bad, 'open').effect,
      ai_readability_pending_on: ['readable_unmeasured'],
    }),
  },
  {
    rule: 'effect_seo_pending',
    breaks: 'Technical SEO not estimated, and waiting on nothing',
    schema: EffectSchema,
    input: () => ({ ...fixNumbered(bad, 'open').effect, technical_seo: null }),
  },
  {
    rule: 'effect_seo_pending',
    breaks: 'Technical SEO estimated, and also waiting on a refused grade',
    schema: EffectSchema,
    input: () => ({
      ...fixNumbered(bad, 'open').effect,
      technical_seo_pending_on: ['grade_refused'],
    }),
  },
  {
    rule: 'effect_absorbed',
    breaks: 'absorbed by another fix, with points of its own left',
    schema: EffectSchema,
    input: () => ({
      ...fixNumbered(bad, 'open').effect,
      technical_seo: 0.5,
      ai_readability: 0,
      ai_readability_pending_on: [],
      absorbed_by: 1,
    }),
  },
  {
    rule: 'fix_last_state',
    breaks: 'open, but last found absent',
    schema: FixSchema,
    input: () => ({ ...fixNumbered(bad, 'open'), last_state: 'not_detected' }),
  },
  {
    rule: 'fix_last_state',
    breaks: 'reopened, but last found absent',
    schema: FixSchema,
    input: () => ({ ...fixNumbered(bad, 'reopened'), last_state: 'not_detected' }),
  },
  {
    rule: 'fix_last_state',
    breaks: 'resolved, but last found present',
    schema: FixSchema,
    input: () => ({ ...fixNumbered(bad, 'verified_resolved'), last_state: 'detected' }),
  },
  {
    rule: 'fix_last_state',
    breaks: 'unable to verify, but last found present',
    schema: FixSchema,
    input: () => ({ ...fixNumbered(challenged, 'unable_to_verify'), last_state: 'detected' }),
  },
  {
    rule: 'fix_gone',
    breaks: 'a gone page on a fix last found present',
    schema: FixSchema,
    input: () => ({ ...fixNumbered(bad, 'open'), gone: { status_code: 404 } }),
  },
  {
    rule: 'page_gone_status',
    breaks: 'gone with a 500',
    schema: PageGoneSchema,
    input: () => ({ status_code: 500 }),
  },
  {
    rule: 'packet_bodies',
    breaks: 'a further body for the packet’s own framework',
    schema: FixSchema,
    input: () => {
      const f = fixNumbered(bad, 'open');
      const body = bodyOf(f.packet!);
      f.packet!.packets = [body];
      return f;
    },
  },
  {
    rule: 'packet_bodies',
    breaks: 'a body for a framework the switch does not list',
    schema: FixSchema,
    input: () => {
      const f = fixNumbered(bad, 'open');
      const body = bodyOf(f.packet!);
      f.packet!.frameworks = [f.packet!.framework];
      f.packet!.packets = [
        { ...body, framework: f.packet!.framework === 'webflow' ? 'wordpress' : 'webflow' },
      ];
      return f;
    },
  },
  {
    rule: 'packet_bodies',
    breaks: 'two bodies for one framework',
    schema: FixSchema,
    input: () => {
      const f = fixNumbered(bad, 'open');
      const body = bodyOf(f.packet!);
      const other = f.packet!.frameworks.find((x) => x !== f.packet!.framework)!;
      f.packet!.packets = [
        { ...body, framework: other },
        { ...body, framework: other },
      ];
      return f;
    },
  },
  {
    rule: 'fix_rank',
    breaks: 'a live fix with no rank',
    schema: FixSchema,
    input: () => ({ ...fixNumbered(bad, 'open'), rank: null }),
  },
  {
    rule: 'fix_rank',
    breaks: 'a resolved fix with a rank',
    schema: FixSchema,
    input: () => ({ ...fixNumbered(bad, 'verified_resolved'), rank: 1 }),
  },
  {
    rule: 'packet_framework',
    breaks: 'the framework missing from the switch',
    schema: FixSchema,
    input: () => {
      const f = fixNumbered(bad, 'open');
      f.packet!.frameworks = f.packet!.frameworks.filter((x) => x !== f.packet!.framework);
      return f;
    },
  },
  // ── Coverage and crawler results ────────────────────────────────────────────────────────────
  {
    rule: 'coverage_gradeable',
    breaks: 'too many gradeable pages',
    schema: CoverageSchema,
    input: () => {
      const c = finished().coverage!;
      return { ...c, gradeable: c.pages_crawled + 1 };
    },
  },
  {
    rule: 'coverage_gradeable',
    breaks: 'too many excluded pages',
    schema: CoverageSchema,
    input: () => {
      const c = partial().coverage!;
      return { ...c, excluded: [{ kind: 'pagination', count: c.pages_crawled }] };
    },
  },
  {
    rule: 'render_cap_pages',
    breaks: 'more pages at the render cap than pages measured',
    schema: CheckSchema,
    input: () => {
      const c = finished();
      return {
        ...c,
        without_js: { ...c.without_js!, reached_render_cap: { pages: 3, of: 2, cap_ms: 5000 } },
      };
    },
  },
  {
    rule: 'full_render_counts',
    breaks: 'a full render whose rendered and unread pages are not its plan',
    schema: CheckSchema,
    input: () => {
      const c = finished();
      return {
        ...c,
        without_js: {
          ...c.without_js!,
          full_render: {
            planned: 37,
            rendered: 0,
            not_rendered: [{ reason: 'measure_failed', pages: 36 }],
          },
        },
      };
    },
  },
  {
    rule: 'coverage_crawled',
    breaks: 'more crawled than discovered',
    schema: CoverageSchema,
    input: () => {
      const c = finished().coverage!;
      return { ...c, pages_discovered: c.pages_crawled - 1 };
    },
  },
  {
    rule: 'coverage_sampled',
    breaks: 'more sampled than the cap',
    schema: CoverageSchema,
    input: () => {
      const c = finished().coverage!;
      return { ...c, pages_sampled: c.sample_strategy.max_pages + 1 };
    },
  },
  {
    rule: 'coverage_robots',
    breaks: 'more excluded by robots.txt than were left unfetched',
    schema: CoverageSchema,
    input: () => {
      const c = finished().coverage!;
      return { ...c, excluded_by_robots: c.pages_discovered - c.pages_crawled + 1 };
    },
  },
  {
    rule: 'coverage_sampled',
    breaks: 'more sampled than crawled, under the cap',
    schema: CoverageSchema,
    input: () => {
      const c = check(clean, 'finished').coverage!;
      return { ...c, pages_sampled: c.pages_crawled + 1 };
    },
  },
  {
    rule: 'crawler_scored',
    breaks: 'a training crawler scored',
    schema: CrawlerResultSchema,
    input: () => ({ ...finished().crawlers.find((r) => r.ua === 'GPTBot')!, scored: true }),
  },
  {
    rule: 'crawler_scored',
    breaks: 'a search crawler not scored',
    schema: CrawlerResultSchema,
    input: () => ({ ...finished().crawlers.find((r) => r.ua === 'OAI-SearchBot')!, scored: false }),
  },
  // ── Check status ────────────────────────────────────────────────────────────────────────────
  {
    rule: 'check_progress',
    breaks: 'progress on a finished check',
    schema: CheckSchema,
    input: () => ({ ...finished(), progress: running().progress }),
  },
  {
    rule: 'check_progress',
    breaks: 'a running check without progress',
    schema: CheckSchema,
    input: () => ({ ...running(), progress: null }),
  },
  {
    rule: 'check_not_started',
    breaks: 'a queued check that started',
    schema: CheckSchema,
    input: () => {
      const c = queued();
      return { ...c, started_at: c.queued_at };
    },
  },
  {
    rule: 'check_progress',
    breaks: 'progress on a deferred check that never started',
    schema: CheckSchema,
    input: () => ({ ...check(challenged, 'deferred'), progress: running().progress }),
  },
  {
    rule: 'check_started',
    breaks: 'a finished check never started',
    schema: CheckSchema,
    input: () => ({ ...finished(), started_at: null }),
  },
  {
    rule: 'check_started',
    breaks: 'a running check never started',
    schema: CheckSchema,
    input: () => ({ ...running(), started_at: null }),
  },
  {
    rule: 'check_finished_at',
    breaks: 'a finished check with no end',
    schema: CheckSchema,
    input: () => ({ ...finished(), finished_at: null }),
  },
  {
    rule: 'check_finished_at',
    breaks: 'a running check with an end',
    schema: CheckSchema,
    input: () => ({ ...running(), finished_at: '2026-10-27T15:43:00Z' }),
  },
  {
    rule: 'check_deferred_until',
    breaks: 'a finished check deferred',
    schema: CheckSchema,
    input: () => ({ ...finished(), deferred_until: '2026-11-01T00:00:00Z' }),
  },
  {
    rule: 'check_deferred_until',
    breaks: 'a deferred check with no date',
    schema: CheckSchema,
    input: () => ({ ...check(challenged, 'deferred'), deferred_until: null }),
  },
  {
    rule: 'check_failure_reason',
    breaks: 'a finished check with a failure',
    schema: CheckSchema,
    input: () => ({ ...finished(), failure_reason: 'timed out' }),
  },
  {
    rule: 'check_failure_reason',
    breaks: 'a failed check with no reason',
    schema: CheckSchema,
    input: () => ({ ...check(challenged, 'failed'), failure_reason: null }),
  },
  {
    rule: 'check_coverage',
    breaks: 'a finished check with no coverage',
    schema: CheckSchema,
    input: () => ({ ...finished(), coverage: null }),
  },
  {
    rule: 'check_coverage',
    breaks: 'a partial check with no coverage',
    schema: CheckSchema,
    input: () => ({ ...partial(), coverage: null }),
  },
  {
    rule: 'check_coverage',
    breaks: 'a queued check with coverage',
    schema: CheckSchema,
    input: () => ({ ...queued(), coverage: finished().coverage }),
  },
  {
    rule: 'job_progress_total',
    breaks: 'a job with more done than its total',
    schema: JobProgressSchema,
    input: () => ({
      state: 'now',
      done: 31,
      total: 30,
      eta_at: '2026-12-02T10:00:00Z',
      latest_at: '2026-12-02T10:00:00Z',
    }),
  },
  {
    rule: 'job_progress_eta',
    breaks: 'a running job with no expected finish',
    schema: JobProgressSchema,
    input: () => ({ state: 'now', done: 3, total: 30, eta_at: null, latest_at: null }),
  },
  {
    rule: 'job_progress_eta',
    breaks: 'a finished job with an expected finish',
    schema: JobProgressSchema,
    input: () => ({
      state: 'done',
      done: 30,
      total: 30,
      eta_at: '2026-12-02T10:00:00Z',
      latest_at: null,
    }),
  },
  {
    rule: 'job_progress_latest',
    breaks: 'a waiting job with a latest finish',
    schema: JobProgressSchema,
    input: () => ({
      state: 'next',
      done: 0,
      total: null,
      eta_at: null,
      latest_at: '2026-12-02T10:00:00Z',
    }),
  },
  {
    rule: 'job_progress_latest',
    breaks: 'a running job expected after its latest finish',
    schema: JobProgressSchema,
    input: () => ({
      state: 'now',
      done: 3,
      total: 30,
      eta_at: '2026-12-02T10:30:00Z',
      latest_at: '2026-12-02T10:00:00Z',
    }),
  },
  {
    rule: 'check_coverage_jobs',
    breaks: 'a finished check whose crawler tests did not finish',
    schema: CheckSchema,
    input: () => ({
      ...finished(),
      coverage: { ...finished().coverage!, jobs: { crawl: true, crawler_tests: false } },
    }),
  },
  {
    rule: 'check_coverage_jobs',
    breaks: 'a partial check below its page cap whose every job finished',
    schema: CheckSchema,
    input: () => ({
      ...partial(),
      coverage: { ...partial().coverage!, jobs: { crawl: true, crawler_tests: true } },
    }),
  },
  {
    rule: 'check_result_link',
    breaks: 'a link that expires at the instant it was sent',
    schema: CheckSchema,
    input: () => {
      const c = check(clean, 'finished');
      return {
        ...c,
        result_email: { ...c.result_email!, link_expires_at: c.result_email!.sent_at },
      };
    },
  },
  {
    rule: 'check_both_grades',
    breaks: 'no AI readability',
    schema: CheckSchema,
    input: () => ({ ...finished(), ai_readability: null }),
  },
  {
    rule: 'check_both_grades',
    breaks: 'no Technical SEO',
    schema: CheckSchema,
    input: () => ({ ...finished(), technical_seo: null }),
  },
  {
    rule: 'check_grades_when_ended',
    breaks: 'Technical SEO on a queued check',
    schema: CheckSchema,
    input: () => ({ ...queued(), technical_seo: finished().technical_seo }),
  },
  {
    rule: 'check_grades_when_ended',
    breaks: 'AI readability on a queued check',
    schema: CheckSchema,
    input: () => ({ ...queued(), ai_readability: withheldAi() }),
  },
  {
    rule: 'i4_withheld',
    breaks: 'a measured grade on the withheld site',
    schema: CheckSchema,
    input: () => ({ ...partial(), ai_readability: finished().ai_readability }),
  },
  // ── Grades ──────────────────────────────────────────────────────────────────────────────────
  {
    rule: 'score_grade_pair',
    breaks: 'a score without a letter',
    schema: TechnicalSeoSchema,
    input: () => ({ ...finished().technical_seo!, grade: null }),
  },
  {
    rule: 'score_grade_pair',
    breaks: 'a letter without a score, on a refused grade',
    schema: TechnicalSeoSchema,
    input: () => {
      const t = finished().technical_seo!;
      return {
        ...t,
        score: null,
        refusal: { ...t.refusal, refused: true, triggers: ['nothing_read'] },
      };
    },
  },
  {
    rule: 'refusal_score',
    breaks: 'refused, with a score',
    schema: TechnicalSeoSchema,
    input: () => {
      const t = finished().technical_seo!;
      return { ...t, refusal: { ...t.refusal, refused: true, triggers: ['nothing_read'] } };
    },
  },
  {
    rule: 'refusal_score',
    breaks: 'not refused, with no score',
    schema: TechnicalSeoSchema,
    input: () => ({ ...finished().technical_seo!, score: null, grade: null }),
  },
  {
    rule: 'withheld_reasons',
    breaks: 'withheld, naming no reason',
    schema: AiReadabilitySchema,
    input: () => ({ ...withheldAi()!, withheld_reasons: [] }),
  },
  {
    rule: 'withheld_reasons',
    breaks: 'given, naming a reason',
    schema: AiReadabilitySchema,
    input: () => ({ ...finished().ai_readability!, withheld_reasons: ['readable_unmeasured'] }),
  },
  {
    rule: 'component_range',
    breaks: 'a component without a score and without a range',
    schema: AiReadabilitySchema,
    input: () => {
      const g = withheldAi() as { components: Record<string, object> };
      return {
        ...g,
        withheld_reasons: ['too_few_crawlers_measured', 'readable_unmeasured'],
        components: {
          ...g.components,
          readable: { score: null, max: 30, heuristic: false, range: null },
        },
      };
    },
  },
  {
    rule: 'component_range',
    breaks: 'a scored component with a range',
    schema: AiReadabilitySchema,
    input: () => {
      const g = withheldAi() as { components: Record<string, object> };
      return {
        ...g,
        components: {
          ...g.components,
          readable: { score: 18, max: 30, heuristic: false, range: { min: 0, max: 30 } },
        },
      };
    },
  },
  {
    rule: 'range_order',
    breaks: 'a component range with min above max',
    schema: AiReadabilitySchema,
    input: () => {
      const g = withheldAi() as { components: Record<string, object> };
      return {
        ...g,
        withheld_reasons: ['too_few_crawlers_measured', 'quotable_unmeasured'],
        components: {
          ...g.components,
          quotable: { score: null, max: 20, heuristic: true, range: { min: 15, max: 5 } },
        },
      };
    },
  },
  {
    rule: 'access_range_mirror',
    breaks: 'access_range differs from the Access component range',
    schema: AiReadabilitySchema,
    input: () => ({ ...withheldAi()!, access_range: { min: 5, max: 30 } }),
  },
  {
    rule: 'withheld_unmeasured',
    breaks: 'withheld with every component scored',
    schema: AiReadabilitySchema,
    input: () => {
      const g = withheldAi() as { components: Record<string, object> };
      return {
        ...g,
        access_range: null,
        components: {
          ...g.components,
          access: { score: 12, max: 40, heuristic: false, range: null },
        },
      };
    },
  },
  {
    rule: 'withheld_reasons_match',
    breaks: 'a reason for a component that has a score',
    schema: AiReadabilitySchema,
    input: () => ({
      ...withheldAi()!,
      withheld_reasons: ['too_few_crawlers_measured', 'signals_unmeasured'],
    }),
  },
  {
    rule: 'withheld_reasons_match',
    breaks: 'the same reason twice',
    schema: AiReadabilitySchema,
    input: () => ({
      ...withheldAi()!,
      withheld_reasons: ['too_few_crawlers_measured', 'too_few_crawlers_measured'],
    }),
  },
  {
    rule: 'withheld_reasons_match',
    breaks: "a fix's reason on a grade",
    schema: AiReadabilitySchema,
    input: () => ({
      ...withheldAi()!,
      withheld_reasons: ['too_few_crawlers_measured', 'crawler_too_few_pages'],
    }),
  },
  {
    rule: 'withheld_reasons_match',
    breaks: "a content fix's reason on a grade",
    schema: AiReadabilitySchema,
    input: () => ({
      ...withheldAi()!,
      withheld_reasons: ['too_few_crawlers_measured', 'check_not_scored'],
    }),
  },
  {
    rule: 'withheld_reasons_match',
    breaks: 'too_few_pages_read beside a reason for a part that has a score',
    schema: AiReadabilitySchema,
    input: () => ({
      ...cutShort('three'),
      withheld_reasons: ['too_few_pages_read', 'signals_unmeasured'],
    }),
  },
  {
    rule: 'withheld_reasons_match',
    breaks: 'too_few_pages_read twice',
    schema: AiReadabilitySchema,
    input: () => ({
      ...cutShort('four'),
      withheld_reasons: ['too_few_pages_read', 'too_few_pages_read'],
    }),
  },
  {
    rule: 'content_score_withheld',
    breaks: 'no score, and no reason',
    schema: ContentSummarySchema,
    input: () => ({ ...finished().content!, score: null, score_withheld: null }),
  },
  {
    rule: 'content_score_withheld',
    breaks: 'a score, and a reason it has none',
    schema: ContentSummarySchema,
    input: () => ({ ...finished().content!, score_withheld: 'no_check_counted' }),
  },
  {
    rule: 'fewer_crawlers',
    breaks: 'scored from fewer crawlers, with Access unscored',
    schema: AiReadabilitySchema,
    input: () => ({ ...withheldAi()!, scored_from_fewer_crawlers: 1 }),
  },
  {
    rule: 'fewer_crawlers',
    breaks: 'scored from "fewer" crawlers that are two',
    schema: AiReadabilitySchema,
    input: () => ({ ...finished().ai_readability!, scored_from_fewer_crawlers: 2 }),
  },
  {
    rule: 'total_sum',
    breaks: 'a total three points off',
    schema: AiReadabilitySchema,
    input: () => {
      const g = finished().ai_readability as { total: number };
      return { ...g, total: g.total + 3 };
    },
  },
  {
    rule: 'total_sum',
    breaks: 'a total from Access, Readable and Signals, summed and not scaled to 100',
    schema: AiReadabilitySchema,
    input: () => ({ ...threePartLetter(), total: 77.2, grade: 'B' }),
  },
  {
    rule: 'total_sum',
    breaks: 'a total from all four with Quotable unscored',
    schema: AiReadabilitySchema,
    input: () => {
      const g: Partial<ReturnType<typeof threePartLetter>> = threePartLetter();
      delete g.total_from;
      return { ...g, total: 77.2, grade: 'B' };
    },
  },
  {
    rule: 'withheld_reasons_match',
    breaks: 'a letter from three parts withheld for Quotable',
    schema: AiReadabilitySchema,
    input: () => ({
      ...threePartWithheld(),
      withheld_reasons: ['readable_unmeasured', 'quotable_unmeasured'],
    }),
  },
  {
    rule: 'withheld_unmeasured',
    breaks: 'a letter from three parts withheld while each of the three is scored',
    schema: AiReadabilitySchema,
    input: () => {
      const g = threePartWithheld();
      return {
        ...g,
        withheld_reasons: ['quotable_unmeasured'],
        components: {
          ...g.components,
          readable: { score: 30, max: 30, heuristic: false, range: null },
        },
      };
    },
  },
  // ── Site ────────────────────────────────────────────────────────────────────────────────────
  {
    rule: 'schedule_timed',
    breaks: 'weekly with neither weekday nor hour',
    schema: SiteSchema,
    input: () => {
      const s = copy(bad.sites[0]!);
      s.schedule = { cadence: 'weekly', iso_weekday: null, hour_local: null };
      return s;
    },
  },
  {
    rule: 'schedule_timed',
    breaks: 'on_deploy with a weekday and hour',
    schema: SiteSchema,
    input: () => {
      const s = copy(bad.sites.find((x) => x.schedule?.cadence === 'on_deploy')!);
      s.schedule = { cadence: 'on_deploy', iso_weekday: 5, hour_local: 6 };
      return s;
    },
  },
  {
    rule: 'schedule_pair',
    breaks: 'weekly with a weekday and no hour',
    schema: SiteSchema,
    input: () => {
      const s = copy(bad.sites[0]!);
      s.schedule!.hour_local = null;
      return s;
    },
  },
  {
    rule: 'schedule_pair',
    breaks: 'on_deploy with an hour and no weekday',
    schema: SiteSchema,
    input: () => {
      const s = copy(bad.sites.find((x) => x.schedule?.cadence === 'on_deploy')!);
      s.schedule = { cadence: 'on_deploy', iso_weekday: null, hour_local: 6 };
      return s;
    },
  },
  {
    rule: 'unkept_audit',
    breaks: 'a schedule',
    schema: SiteSchema,
    input: () => ({
      ...copy(clean.sites[0]!),
      schedule: { cadence: 'weekly', iso_weekday: 5, hour_local: 6 },
    }),
  },
  {
    rule: 'unkept_audit',
    breaks: 'a client report',
    schema: SiteSchema,
    input: () => ({
      ...copy(clean.sites[0]!),
      client_report: copy(challenged.sites[0]!.client_report),
    }),
  },
  {
    rule: 'unkept_audit',
    breaks: 'an owner',
    schema: SiteSchema,
    input: () => ({ ...copy(clean.sites[0]!), owner_seat_id: challenged.seats[0]!.id }),
  },
  {
    rule: 'client_report_cadence',
    breaks: 'a report on each deploy',
    schema: SiteSchema,
    input: () => {
      const s = copy(challenged.sites[0]!);
      s.client_report!.cadence = 'on_deploy';
      return s;
    },
  },
  // ── AlertRule ───────────────────────────────────────────────────────────────────────────────
  {
    rule: 'alert_threshold',
    breaks: 'a text-drop rule with no threshold',
    schema: AlertRuleSchema,
    input: () => ({ ...rule(bad, 'text_drop'), threshold_points: null }),
  },
  {
    rule: 'alert_threshold',
    breaks: 'another rule with a threshold',
    schema: AlertRuleSchema,
    input: () => ({ ...rule(bad, 'crawler_blocked'), threshold_points: 10 }),
  },
  {
    rule: 'alert_fired_pair',
    breaks: 'when, without which check',
    schema: AlertRuleSchema,
    input: () => ({ ...rule(bad, 'crawler_blocked'), last_fired_check_id: null }),
  },
  {
    rule: 'alert_fired_pair',
    breaks: 'which check, without when',
    schema: AlertRuleSchema,
    input: () => ({ ...rule(bad, 'text_drop'), last_fired_check_id: bad.checks[0]!.id }),
  },
  // ── Report ──────────────────────────────────────────────────────────────────────────────────
  {
    rule: 'report_sent',
    breaks: 'a ready report with a send time',
    schema: ReportSchema,
    input: () => ({ ...report(bad, (r) => r.status === 'ready'), sent_at: '2026-10-30T10:05:00Z' }),
  },
  {
    rule: 'report_sent',
    breaks: 'a sent report with no send time',
    schema: ReportSchema,
    input: () => ({ ...report(challenged, (r) => r.status === 'sent'), sent_at: null }),
  },
  {
    rule: 'report_send_time',
    breaks: 'held, with no time',
    schema: ReportSchema,
    input: () => ({ ...report(challenged, (r) => r.status === 'held'), scheduled_for: null }),
  },
  {
    rule: 'report_send_time',
    breaks: 'scheduled, with no time',
    schema: ReportSchema,
    input: () => ({ ...report(challenged, (r) => r.status === 'scheduled'), scheduled_for: null }),
  },
  {
    rule: 'report_slug',
    breaks: 'a public link with no slug',
    schema: ReportSchema,
    input: () => ({ ...report(bad, (r) => r.kind === 'public_link'), public_slug: null }),
  },
  {
    rule: 'report_slug',
    breaks: 'a PDF with a slug',
    schema: ReportSchema,
    input: () => ({ ...report(bad, (r) => r.kind === 'audit_pdf'), public_slug: 'audit' }),
  },
  {
    rule: 'report_open_tracking',
    breaks: 'an open with tracking off',
    schema: ReportSchema,
    input: () => ({ ...report(challenged, (r) => r.opened_at !== null), open_tracking: false }),
  },
  // ── AccessTest ──────────────────────────────────────────────────────────────────────────────
  {
    rule: 'observed_owner_logs',
    breaks: 'observed, from our own egress',
    schema: AccessTestSchema,
    // An owner-log line has none of the worker's request fields, so those go too.
    input: () => ({
      ...servedRow(),
      evidence_class: 'observed',
      request_signing: null,
      signature_verified: null,
      worker_release: null,
    }),
  },
  {
    rule: 'observed_owner_logs',
    breaks: 'owner logs, classed as simulated',
    schema: AccessTestSchema,
    input: () => ({ ...servedRow(), source_ip_class: 'owner_logs', fly_region: null }),
  },
  {
    rule: 'access_request_line',
    breaks: 'a method without a version',
    schema: AccessTestSchema,
    input: () => ({ ...copy(bad.access_tests[0]!), http_version: null }),
  },
  {
    rule: 'access_request_line',
    breaks: 'a version without a method',
    schema: AccessTestSchema,
    input: () => ({ ...copy(bad.access_tests[0]!), method: null }),
  },
  {
    rule: 'access_identity_ua',
    breaks: 'a crawler named on the control row',
    schema: AccessTestSchema,
    input: () => ({ ...blockedRow(), identity_role: 'control', tagged: false }),
  },
  {
    rule: 'access_identity_ua',
    breaks: 'a crawler row naming no crawler',
    schema: AccessTestSchema,
    input: () => ({ ...blockedRow(), ua: null }),
  },
  {
    rule: 'control_untagged',
    breaks: 'the control carrying our tag',
    schema: AccessTestSchema,
    input: () => ({ ...controlRow(), tagged: true }),
  },
  {
    rule: 'access_witness',
    breaks: 'a witness on a row that is not a user-agent block',
    schema: AccessTestSchema,
    input: () => ({ ...servedRow(), witness: { role: 'crawler', ua: 'ChatGPT-User' } }),
  },
  {
    rule: 'access_witness',
    breaks: 'a user-agent block with no witness',
    schema: AccessTestSchema,
    input: () => ({ ...blockedRow(), witness: null }),
  },
  {
    rule: 'witness_other',
    breaks: 'the refused crawler as its own witness',
    schema: AccessTestSchema,
    input: () => ({ ...blockedRow(), witness: { role: 'crawler', ua: 'GPTBot' } }),
  },
  {
    rule: 'fly_region',
    breaks: 'a Fly region on a request from elsewhere',
    schema: AccessTestSchema,
    input: () => ({ ...otherEgressRow(), fly_region: 'iad' }),
  },
  {
    rule: 'fly_region',
    breaks: 'a Fly request with no region',
    schema: AccessTestSchema,
    input: () => ({ ...blockedRow(), fly_region: null }),
  },
  {
    rule: 'timing_order',
    breaks: 'a connection ready before its address was looked up',
    schema: AccessTestSchema,
    input: () => ({
      ...blockedRow(),
      timing: { dns_ms: 50, connect_ms: 10, ttfb_ms: 60, total_ms: 70 },
    }),
  },
  {
    rule: 'worker_request',
    breaks: "an owner-log line carrying the worker's request fields",
    schema: AccessTestSchema,
    input: () => ({
      ...ownerLogRow(),
      request_signing: 'unsigned',
      signature_verified: 'not_observable',
      worker_release: '0123456789ab',
    }),
  },
  {
    rule: 'worker_request',
    breaks: 'a worker request with none of its fields',
    schema: AccessTestSchema,
    input: () => ({
      ...blockedRow(),
      request_signing: null,
      signature_verified: null,
      worker_release: null,
    }),
  },
  {
    rule: 'worker_request_whole',
    breaks: 'a worker request with its release missing',
    schema: AccessTestSchema,
    input: () => ({ ...blockedRow(), worker_release: null }),
  },
  // ── RobotsEvidence ──────────────────────────────────────────────────────────────────────────
  {
    rule: 'robots_body',
    breaks: 'a body kept from a file not read whole',
    schema: RobotsEvidenceSchema,
    input: () => ({ ...robotsEvidence(), body: 'User-agent: *', body_complete: false }),
  },
  {
    rule: 'robots_body',
    breaks: 'a file read whole with no body kept',
    schema: RobotsEvidenceSchema,
    input: () => ({ ...robotsEvidence(), body: null, body_complete: true }),
  },
  // ── StackSignals ────────────────────────────────────────────────────────────────────────────
  {
    rule: 'frontend_markers_order',
    breaks: 'a marker listed twice',
    schema: StackSignalsSchema,
    input: () => ({
      cms: 'custom',
      detected_from: 'HTML and response headers',
      frontend_markers: ['next_data_script', 'next_data_script'],
    }),
  },
  {
    rule: 'frontend_markers_order',
    breaks: 'markers out of the enum order',
    schema: StackSignalsSchema,
    input: () => ({
      cms: 'custom',
      detected_from: 'HTML and response headers',
      frontend_markers: ['wp_content_path', 'next_static_path'],
    }),
  },
  // ── DeclarationFetch ────────────────────────────────────────────────────────────────────────
  {
    rule: 'declaration_answer',
    breaks: 'a status with no answer',
    schema: DeclarationFetchSchema,
    input: () => ({ ...unanswered('no_response'), status: 200 }),
  },
  {
    rule: 'declaration_answer',
    breaks: 'an answer with no status',
    schema: DeclarationFetchSchema,
    input: () => ({ ...answered(), status: null }),
  },
  {
    rule: 'declaration_bytes',
    breaks: 'a byte count with no answer',
    schema: DeclarationFetchSchema,
    input: () => ({ ...unanswered('no_response'), bytes: 3, bytes_complete: true }),
  },
  {
    rule: 'declaration_bytes',
    breaks: 'an answer with no byte count',
    schema: DeclarationFetchSchema,
    input: () => ({ ...answered(), bytes: null }),
  },
  {
    rule: 'declaration_media_type',
    breaks: 'a media type with no answer',
    schema: DeclarationFetchSchema,
    input: () => ({ ...unanswered('no_response'), media_type: 'text/plain' }),
  },
  {
    rule: 'declaration_not_requested',
    breaks: 'a reason not to request on a request that was answered',
    schema: DeclarationFetchSchema,
    input: () => ({ ...answered(), not_requested: 'budget' }),
  },
  {
    rule: 'declaration_not_requested',
    breaks: 'not requested, with no reason',
    schema: DeclarationFetchSchema,
    input: () => ({ ...unanswered('not_requested'), not_requested: null }),
  },
  {
    rule: 'declaration_cache_answer',
    breaks: 'a kept declaration that was never requested',
    schema: DeclarationFetchSchema,
    input: () => ({ ...unanswered('not_requested'), from_cache: true }),
  },
  // ── PageResult head text ────────────────────────────────────────────────────────────────────
  {
    rule: 'head_text_absent',
    breaks: 'a length for a title the page does not declare',
    schema: PageTitleSchema,
    input: () => ({ text: null, chars: 3, cut: false }),
  },
  // ── UsageEvent ──────────────────────────────────────────────────────────────────────────────
  {
    rule: 'usage_billable',
    breaks: 'a refused result billed',
    schema: UsageEventSchema,
    input: () => ({
      ...copy(bad.usage_events.find((u) => u.result === 'refused')!),
      billable: true,
    }),
  },
  // ── Change ──────────────────────────────────────────────────────────────────────────────────
  {
    rule: 'change_severity',
    breaks: 'an opened change with no severity',
    schema: ChangeSchema,
    input: () => ({ ...changeOf(bad, 'opened'), severity: null }),
  },
  {
    rule: 'change_severity',
    breaks: 'a changed row with a severity',
    schema: ChangeSchema,
    input: () => ({ ...changeOf(bad, 'changed'), severity: 'warn' }),
  },
  {
    rule: 'change_resolved_info',
    breaks: 'a resolved change called bad',
    schema: ChangeSchema,
    input: () => ({ ...changeOf(bad, 'resolved'), severity: 'bad' }),
  },
  {
    rule: 'change_baseline',
    breaks: 'a baseline row with a grade delta',
    schema: ChangeSchema,
    input: () => ({
      ...changeOf(bad, 'baseline'),
      grade_deltas: copy(changeOf(bad, 'changed').grade_deltas),
    }),
  },
  {
    rule: 'change_baseline',
    breaks: 'a baseline row naming a fix',
    schema: ChangeSchema,
    input: () => ({ ...changeOf(bad, 'baseline'), fix_id: bad.fixes[0]!.id }),
  },
  {
    rule: 'change_baseline',
    breaks: 'a baseline row about something other than the grade',
    schema: ChangeSchema,
    input: () => ({ ...changeOf(bad, 'baseline'), subject: 'deploy' }),
  },
  // ── Page facts ──────────────────────────────────────────────────────────────────────────────
  {
    rule: 'redirect_status',
    breaks: 'a hop that answered 200',
    schema: PageResultSchema,
    input: () => ({ ...pageWith({ redirect: { hops: [hop(200)], loop: false } }) }),
  },
  {
    rule: 'redirect_loop',
    breaks: 'a loop with no hops',
    schema: PageResultSchema,
    input: () => pageWith({ redirect: { hops: [], loop: true } }),
  },
  {
    rule: 'canonical_href',
    breaks: 'a resolved canonical with no href',
    schema: PageResultSchema,
    input: () => pageWith({ canonical_declared: { href: null, url: 'https://a.test/x' } }),
  },
  {
    rule: 'links_read_html',
    breaks: 'links read on a response that was not HTML',
    schema: PageResultSchema,
    input: () => pageWith({ is_html: false, links_read: true }),
  },
  {
    rule: 'robots_verdict',
    breaks: 'a verdict robots.txt cannot give',
    schema: PageResultSchema,
    input: () => pageWith({ robots_search: [{ ua: 'Googlebot', verdict: 'challenged_ua' }] }),
  },
  {
    rule: 'robots_ua_unique',
    breaks: 'two verdicts for one search engine',
    schema: PageResultSchema,
    input: () =>
      pageWith({
        robots_search: [
          { ua: 'Googlebot', verdict: 'allowed' },
          { ua: 'Googlebot', verdict: 'disallowed_by_robots' },
        ],
      }),
  },
];

// ── Every rule goes through rules.ts ───────────────────────────────────────────────────────────

type Schema = z.core.$ZodType;
type Check = z.core.$ZodCheck;
const checksOf = (schema: Schema): Check[] =>
  (schema._zod.def as { checks?: Check[] }).checks ?? [];
const kindOf = (check: Check) => check._zod.def.check;

/**
 * Built-in zod checks, matched by class rather than by the kind name a check reports about itself:
 * bounds, lengths and formats, which report zod's own issues.
 */
const BUILT_IN_CHECKS = [
  z.core.$ZodCheckStringFormat,
  z.core.$ZodCheckStartsWith,
  z.core.$ZodCheckGreaterThan,
  z.core.$ZodCheckLessThan,
  z.core.$ZodCheckMinLength,
  z.core.$ZodCheckMaxLength,
];

const isZod = (v: unknown) => typeof v === 'object' && v !== null && '_zod' in v;

/** Every function in a definition, by key, without descending into the schemas and checks it holds. */
function functionsIn(
  def: object,
  at = '',
  seen = new Set<object>(),
): { key: string; fn: string }[] {
  if (seen.has(def)) return [];
  seen.add(def);
  return Object.entries(def).flatMap(([key, value]) => {
    const here = at ? `${at}.${key}` : key;
    if (typeof value === 'function') return [{ key: here, fn: String(value) }];
    if (typeof value !== 'object' || value === null || isZod(value) || value instanceof RegExp) {
      return [];
    }
    return functionsIn(value as object, here, seen);
  });
}

/** The functions zod itself puts in a built-in check: the default `when` of the length checks. */
const ZOD_OWN_FUNCTIONS = new Set(
  [z.string().min(1), z.string().max(1), z.array(z.string()).min(1), z.array(z.string()).max(1)]
    .flatMap((s) => checksOf(s))
    .flatMap((check) => functionsIn(check._zod.def))
    .map(({ key, fn }) => `${key}=${fn}`),
);

/** A function's source, read so that a function's own `toString` cannot change the answer. */
const sourceOf = (fn: unknown) => Function.prototype.toString.call(fn);

/** The run function of each built-in check class, from fresh checks made through zod's API. */
const ZOD_OWN_RUNS = new Set(
  [
    z.string().regex(/a/),
    z.string().startsWith('a'),
    z.number().min(0).max(1),
    z.string().min(1).max(1),
    z.array(z.string()).min(1).max(1),
  ]
    .flatMap((s) => checksOf(s))
    .map((check) => sourceOf(check._zod.check)),
);

/**
 * Everything under `root` that could report a problem of its own, other than a check `rules` made:
 * a check that is not a built-in class; a built-in check whose run function is not zod's own, or that
 * holds a function zod did not put there (a custom format, a custom message, an overwrite); and a
 * schema whose definition holds a function at all (z.stringFormat, z.custom, a catch). `nodes` throws on a schema kind it does not know, which
 * includes transforms and preprocess (type "pipe") and z.lazy.
 */
function checksNotFromRules(root: Schema): string[] {
  return nodes(root).flatMap(({ schema, path }) => {
    const at = path || '(root)';
    const own = functionsIn(schema._zod.def).map(
      ({ key }) => `${at}: the schema runs its own ${key}`,
    );
    const checks = checksOf(schema)
      .filter((check) => !RULE_CHECKS.has(check))
      .flatMap((check) => {
        if (!BUILT_IN_CHECKS.some((C) => check instanceof C)) {
          return [`${at}: ${kindOf(check)} is neither built in nor made by rules()`];
        }
        if (!ZOD_OWN_RUNS.has(sourceOf(check._zod.check))) {
          return [`${at}: ${kindOf(check)} runs a function that is not zod's own`];
        }
        return functionsIn(check._zod.def)
          .filter(({ key, fn }) => !ZOD_OWN_FUNCTIONS.has(`${key}=${fn}`))
          .map(({ key }) => `${at}: ${kindOf(check)} runs its own ${key}`);
      });
    return [...own, ...checks];
  });
}

const exportedSchemas = Object.entries(contract as Record<string, unknown>).filter(
  (entry): entry is [string, Schema] =>
    typeof entry[1] === 'object' && entry[1] !== null && '_zod' in entry[1],
);

/** The rule and direction of each issue a case's parse reports. */
function reported(c: RuleCase): { rule: unknown; direction: unknown }[] {
  const result = c.schema.safeParse(c.input());
  return (result.error?.issues ?? []).map((issue) => {
    const params = (issue as { params?: { rule?: unknown; direction?: unknown } }).params;
    return { rule: params?.rule, direction: params?.direction };
  });
}

/** A genuine built-in check whose run function was replaced by hand. */
function rerun(spoofSource = false): z.core.$ZodCheck<string> {
  const check = z.startsWith('');
  const run = check._zod.check;
  const replaced: typeof run = (payload) => {
    if (payload.value === 'x') payload.issues.push({ code: 'custom', message: 'x', input: 'x' });
    run(payload);
  };
  if (spoofSource) replaced.toString = () => String(run);
  check._zod.check = replaced;
  return check as z.core.$ZodCheck<string>;
}

/** A custom check that claims to be a built-in max-length check, by kind name only. */
function spoofed(): z.core.$ZodCheck<string> {
  const check = z.superRefine<string>(() => {});
  (check._zod.def as { check: string }).check = 'max_length';
  return check;
}

describe('every rule is defined in rules.ts, with a case for each way it breaks', () => {
  it("every check in every exported schema is built in, runs only zod's code, or is made by rules()", () => {
    const found = exportedSchemas.flatMap(([name, schema]) =>
      checksNotFromRules(schema).map((at) => `${name} ${at}`),
    );
    expect(exportedSchemas.length).toBeGreaterThan(80);
    expect(found).toEqual([]);
  });

  it('the walk catches each other way zod lets a schema report a problem of its own', () => {
    const inner = (field: Schema) =>
      z.strictObject({ a: z.array(z.strictObject({ b: field }).nullable()) }) as Schema;
    const found = (schema: Schema) => {
      try {
        return checksNotFromRules(schema).length > 0;
      } catch {
        return true; // a schema kind the walk does not know is refused, not skipped
      }
    };
    const escapes: Record<string, Schema> = {
      superRefine: inner(z.string().superRefine(() => {})),
      refine: inner(z.string().refine(() => true)),
      'with(z.refine)': inner(z.string().with(z.refine(() => true))),
      'check(function)': inner(z.string().check(() => {})),
      'check(z.superRefine)': inner(z.string().check(z.superRefine(() => {}))),
      overwrite: inner(z.string().overwrite((v) => v)),
      'z.custom': inner(z.custom<string>(() => true)),
      transform: inner(z.string().transform((v) => v)),
      preprocess: inner(z.preprocess((v) => v, z.string())),
      'refine on the object itself': z.strictObject({ a: z.string() }).refine(() => true),
      'z.stringFormat as a field': inner(z.stringFormat('x', (v) => v !== 'x')),
      'check(z.stringFormat)': inner(z.string().check(z.stringFormat('x', (v) => v !== 'x'))),
      'a built-in check with its own message': inner(z.string().regex(/a/, 'a business rule')),
      'a length check with its own when': inner(
        z.string().check(z.minLength(1, { when: () => true } as never)),
      ),
      'a custom check reporting a built-in kind': inner(z.string().check(spoofed())),
      'a built-in check whose run function was replaced': inner(z.string().check(rerun())),
      "a replaced run function claiming zod's source": inner(z.string().check(rerun(true))),
      'z.lazy': inner(z.lazy(() => z.string())),
      catch: inner(z.string().catch('x')),
    };
    const missed = Object.keys(escapes).filter((name) => !found(escapes[name]!));
    expect(missed).toEqual([]);
    // ...while the same field built through rules(), and every built-in the contract uses, pass.
    expect(found(inner(z.string().check(rules(() => {}))))).toBe(false);
    const builtIns = z.string().min(1).max(5).regex(/a/).startsWith('a');
    expect(found(inner(builtIns))).toBe(false);
    expect(found(inner(z.array(z.number().min(0).max(1)).max(3)))).toBe(false);
  });

  it('no two rules share a message', () => {
    const messages = Object.values(RULES).map((r) => r.message);
    expect(new Set(messages).size).toBe(messages.length);
  });

  it('every rule has a case, and every two-way rule cases that break it in both directions', () => {
    const missing = (Object.keys(RULES) as RuleId[]).flatMap((id) => {
      const cases = CASES.filter((c) => c.rule === id);
      if (cases.length === 0) return [`${id}: no case`];
      if (!RULES[id].twoWay) return [];
      const directions = new Set(cases.flatMap((c) => reported(c).map((r) => r.direction)));
      return ['first_without_second', 'second_without_first']
        .filter((d) => !directions.has(d))
        .map((d) => `${id}: no case breaks it ${d}`);
    });
    expect(Object.keys(RULES).length).toBeGreaterThan(40);
    expect(missing).toEqual([]);
  });
});

describe('an AI letter from Access, Readable and Signals (total_from)', () => {
  it('parses given, with Quotable unscored or scored, its total the three scaled to 100', () => {
    expect(AiReadabilitySchema.safeParse(threePartLetter()).success).toBe(true);
    const scored = threePartLetter();
    const quotable = { score: 20, max: 20, heuristic: true, range: null };
    expect(
      AiReadabilitySchema.safeParse({ ...scored, components: { ...scored.components, quotable } })
        .success,
    ).toBe(true);
  });

  it('parses withheld for a part of its total, naming no quotable_unmeasured', () => {
    expect(AiReadabilitySchema.safeParse(threePartWithheld()).success).toBe(true);
  });

  it('is absent from the grades of the three fixtures read here: a four-part grade reads as before', () => {
    const grades = [bad, clean, challenged].flatMap((d) =>
      d.checks.flatMap((c) => (c.ai_readability ? [c.ai_readability] : [])),
    );
    expect(grades.length).toBeGreaterThan(0);
    expect(grades.filter((g) => 'total_from' in g)).toEqual([]);
  });
});

/** A letter withheld because the crawl was cut short before five gradeable pages: every part scored. */
const cutShort = (from: 'three' | 'four') => {
  const g = threePartLetter();
  const quotable = { score: 14.1, max: 20, heuristic: true, range: null };
  const four: Record<string, unknown> = { ...g, components: { ...g.components, quotable } };
  delete four.total_from;
  return {
    ...(from === 'three' ? g : four),
    withheld: true as const,
    withheld_reasons: ['too_few_pages_read'],
    total: null,
    grade: null,
  };
};

describe('too_few_pages_read: a crawl cut short before five gradeable pages', () => {
  it('parses a letter withheld for it alone, every part scored, from three parts or four', () => {
    expect(AiReadabilitySchema.safeParse(cutShort('three')).success).toBe(true);
    expect(AiReadabilitySchema.safeParse(cutShort('four')).success).toBe(true);
  });

  it('parses it named first, beside the reason an unscored part gives', () => {
    const g = threePartWithheld();
    const both = { ...g, withheld_reasons: ['too_few_pages_read', 'readable_unmeasured'] };
    expect(AiReadabilitySchema.safeParse(both).success).toBe(true);
  });

  it('does not excuse a missing reason: an unscored part still names its own', () => {
    const g = threePartWithheld();
    const r = AiReadabilitySchema.safeParse({ ...g, withheld_reasons: ['too_few_pages_read'] });
    expect(r.success).toBe(false);
  });

  it('does not let a given letter name it', () => {
    const r = AiReadabilitySchema.safeParse({
      ...threePartLetter(),
      withheld_reasons: ['too_few_pages_read'],
    });
    expect(r.success).toBe(false);
  });
});

describe('each rule, broken alone, is the one reason the parse fails', () => {
  it.each(CASES.map((c) => [c.rule, c.breaks, c] as const))('%s (%s)', (_rule, _breaks, c) => {
    const result = c.schema.safeParse(c.input());
    expect(result.success).toBe(false);
    expect(result.error!.issues.map((i) => i.message)).toEqual([RULES[c.rule].message]);
    expect(reported(c).map((r) => r.rule)).toEqual([c.rule]);
  });
});

// ── Budgets and caps ───────────────────────────────────────────────────────────────────────────

/** The UTF-8 byte budget of every crawled-text field, by entity and field path. */
const CRAWLED_BUDGETS: Record<string, number> = {
  'AccessTest.identity_sent': 512,
  'AccessTest.request_headers[].name': 128,
  'AccessTest.request_headers[].value': 1024,
  'AccessTest.headers[].name': 128,
  'AccessTest.headers[].value': 1024,
  'AccessTest.body_excerpt': 2000,
  'Change.cause.diff.removed[]': 500,
  'Change.cause.diff.added[]': 500,
  'Change.evidence.pointer': 500,
  'Change.before[]': 500,
  'Change.after[]': 500,
  'Check.signals[].evidence': 500,
  'LinkEdge.anchor_text': 2000,
  'PageResult.canonical_declared.href': 8192,
  'PageResult.hreflang.links[].hreflang': 256,
  'PageResult.title.text': 512,
  'PageResult.meta_description.text': 1024,
};

/** The most entries every capped array may hold, and the most characters every capped string. */
const CAPS: Record<string, number> = {
  'AccessTest.limitations': 8,
  'AccessTest.limitations[]': 500,
  'AccessTest.request_headers': 32,
  'AccessTest.headers': 32,
  'Change.cause.diff.removed': 50,
  'Change.cause.diff.added': 50,
  'Change.before': 50,
  'Change.after': 50,
  'Check.coverage.indexing.sitemap_disallowed.urls': 10,
  'Check.coverage.indexing.noindex_listed.urls': 10,
  'PageResult.redirect.hops': 6,
  'PageResult.hreflang.links': 256,
  'AccessTest.witness.ua': 64,
};

// Built inside each test, not at load, so a schema the walk refuses fails the walk test above by
// name instead of failing this file before any test runs.
// A union option adds "<n>" to the path; drop it, and the dot it leaves at the root of a union.
const fieldKey = (owner: string, path: string) =>
  `${owner}.${path.replace(/<\d+>/g, '').replace(/^\./, '')}`;
const COLLECTIONS = new Set<string>(ENTITIES.flatMap((e) => (e.collection ? [e.collection] : [])));

/** Every field of every entity, and of the fixture dataset itself outside its entity collections. */
const entityNodes = () => [
  ...ENTITIES.flatMap((e) =>
    nodes(e.schema).map((n) => ({ key: fieldKey(e.name, n.path), schema: n.schema })),
  ),
  ...nodes(FixtureDatasetSchema)
    .filter((n) => n.path !== '' && !COLLECTIONS.has(n.path.split(/[.[]/)[0]!))
    .map((n) => ({ key: fieldKey('FixtureDataset', n.path), schema: n.schema })),
];

/**
 * The bounds of every number that is not a plain count. Every other number in the contract must be a
 * count, a whole number in [0, inf): a test below requires exactly that, so a bound that moves, or a
 * whole number that stops being one, shows up here.
 */
const BOUNDS: Record<string, string> = {
  // Unbounded here because the billing_period rule allows exactly 1 or 12.
  'Account.billing_period_months': 'int (-inf, inf)',
  'Account.limits.sites': 'int [1, inf)',
  'Account.limits.seats': 'int [1, inf)',
  'Account.limits.pages_per_audit': 'int [1, inf)',
  'Site.schedule.iso_weekday': 'int [1, 7]',
  'Site.schedule.hour_local': 'int [0, 23]',
  'Site.client_report.iso_weekday': 'int [1, 7]',
  'Check.coverage.sample_strategy.max_pages': 'int [1, inf)',
  'Check.technical_seo.score': '[0, 100]',
  'Check.technical_seo.breakdown.orphanRatioScore': '[0, 1]',
  'Check.technical_seo.breakdown.depthScore': '[0, 1]',
  'Check.technical_seo.breakdown.anchorDiversityScore': '[0, 1]',
  'Check.technical_seo.breakdown.structureScore': '[0, 1]',
  'Check.technical_seo.site_structure_score': '[0, 100]',
  'Check.ai_readability.total': '[0, 100]',
  'Check.ai_readability.components.access.score': '[0, 40]',
  'Check.ai_readability.components.readable.score': '[0, 30]',
  'Check.ai_readability.components.quotable.score': '[0, 20]',
  'Check.ai_readability.components.signals.score': '[0, 10]',
  'Check.ai_readability.access_range.min': '[0, 40]',
  'Check.ai_readability.access_range.max': '[0, 40]',
  'Check.ai_readability.components.access.range.min': '[0, 40]',
  'Check.ai_readability.components.access.range.max': '[0, 40]',
  'Check.ai_readability.components.readable.range.min': '[0, 30]',
  'Check.ai_readability.components.readable.range.max': '[0, 30]',
  'Check.ai_readability.components.quotable.range.min': '[0, 20]',
  'Check.ai_readability.components.quotable.range.max': '[0, 20]',
  'Check.ai_readability.components.signals.range.min': '[0, 10]',
  'Check.ai_readability.components.signals.range.max': '[0, 10]',
  // A mean, so not a whole number.
  'Check.structure.avg_click_depth': '[0, inf)',
  'Check.structure.hub_pagerank_share': '[0, 1]',
  'Check.structure.generic_anchor_share': '[0, 1]',
  'Check.without_js.site_text_share': '[0, 1]',
  'Check.without_js.reached_render_cap.cap_ms': 'int [1, inf)',
  'Check.without_js.full_render.not_rendered[].pages': 'int [1, inf)',
  // Seconds of compute, so not a whole number.
  'UsageEvent.compute_seconds': '[0, inf)',
  'Check.content.score': '[0, 100]',
  'Check.crawlers[].status': 'int [100, 599]',
  'Check.crawlers[].text_share': '[0, 1]',
  'Check.crawlers[].by_template[].status': 'int [100, 599]',
  'Check.competitors[].text_share': '[0, 1]',
  'Check.competitors[].technical_seo.score': '[0, 100]',
  'Check.competitors[].ai_readability.score': '[0, 100]',
  'Check.progress.recent_fetches[].status': 'int [100, 599]',
  'PageResult.status_code': 'int [100, 599]',
  'PageResult.redirect.hops[].status': 'int [100, 599]',
  'Fix.gone.status_code': 'int [100, 599]',
  'PageResult.pagerank_share': '[0, 1]',
  'PageResult.without_js.text_share': '[0, 1]',
  'AccessTest.raw_status': 'int [100, 599]',
  'Fix.rank': 'int [1, inf)',
  // A count or a share (or a yes/no, which is not a number).
  'Fix.before_after[].today': '[0, inf)',
  'Fix.before_after[].after': '[0, inf)',
  'Fix.effect.technical_seo': '[-100, 100]',
  'Fix.effect.ai_readability': '[-100, 100]',
  'Fix.effect.absorbed_by': 'int [1, inf)',
  'Check.ai_readability.scored_from_fewer_crawlers': 'int [1, inf)',
  'Fix.effort.minutes': 'int [1, inf)',
  'Fix.effort.templates': 'int [1, inf)',
  'Fix.effort.deploys': 'int [1, inf)',
  'Change.grade_deltas[].from_score': '[0, 100]',
  'Change.grade_deltas[].to_score': '[0, 100]',
  'AlertRule.threshold_points': '[0, 100]',
  'AccessTest.timing.dns_ms': 'int [0, 120000]',
  'AccessTest.timing.connect_ms': 'int [0, 120000]',
  'AccessTest.timing.ttfb_ms': 'int [0, 120000]',
  'AccessTest.timing.total_ms': 'int [0, 120000]',
};
const COUNT = 'int [0, inf)';

/** A number's bounds as an interval, from its own checks, marked `int` when it must be whole. */
function interval(schema: Schema): string {
  let lo = '(-inf';
  let hi = 'inf)';
  for (const check of checksOf(schema)) {
    const d = check._zod.def as unknown as { value: number; inclusive: boolean };
    if (check instanceof z.core.$ZodCheckGreaterThan) lo = `${d.inclusive ? '[' : '('}${d.value}`;
    if (check instanceof z.core.$ZodCheckLessThan) hi = `${d.value}${d.inclusive ? ']' : ')'}`;
  }
  return `${schemaFormat(schema) === 'safeint' ? 'int ' : ''}${lo}, ${hi}`;
}

describe('budgets and caps', () => {
  it('the budget table names exactly the fields declared with crawledText, at their budgets', () => {
    const declared = Object.fromEntries(
      entityNodes()
        .filter((n) => CRAWLED_TEXT_BUDGETS.has(n.schema as object))
        .map((n) => [n.key, CRAWLED_TEXT_BUDGETS.get(n.schema as object)]),
    );
    expect(declared).toEqual(CRAWLED_BUDGETS);
  });

  it('the cap table names exactly the capped arrays and strings, at the caps they declare', () => {
    const declared = Object.fromEntries(
      entityNodes()
        .filter((n) => ['array', 'string'].includes(schemaType(n.schema)))
        .filter((n) => maxLength(n.schema) !== undefined)
        .map((n) => [n.key, maxLength(n.schema)]),
    );
    expect(declared).toEqual(CAPS);
  });

  it.each(Object.entries(CRAWLED_BUDGETS))('%s holds %i bytes and not one more', (key, budget) => {
    const node = entityNodes().find(
      (n) => n.key === key && CRAWLED_TEXT_BUDGETS.has(n.schema as object),
    )!;
    const s = node.schema as z.ZodType;
    expect(s.safeParse('a'.repeat(budget)).success).toBe(true);
    expect(s.safeParse('a\u{1F600}b').success).toBe(true); // a well-formed pair is not a lone half
    expect(s.safeParse('a'.repeat(budget + 1)).success).toBe(false);
    expect(s.safeParse('é'.repeat(Math.floor(budget / 2) + 1)).success).toBe(false);
    // Over budget is the one issue reported; the rest of the string is not scanned for surrogates.
    const over = s.safeParse('a'.repeat(budget) + '\ud800');
    expect(over.error!.issues.map((i) => i.message)).toEqual([RULES.crawled_text_budget.message]);
  });
});

describe('numeric bounds', () => {
  const numbers = () => entityNodes().filter((n) => schemaType(n.schema) === 'number');

  it('every number is a whole-number count unless the bounds table names it, at those bounds', () => {
    const declared = Object.fromEntries(numbers().map((n) => [n.key, interval(n.schema)]));
    const expected = Object.fromEntries(Object.keys(declared).map((k) => [k, BOUNDS[k] ?? COUNT]));
    expect(declared).toEqual(expected);
    expect(Object.keys(BOUNDS).filter((k) => !(k in declared))).toEqual([]);
    expect(Object.values(declared).filter((v) => v === COUNT).length).toBeGreaterThan(30);
  });

  it.each(Object.entries(BOUNDS))('%s takes %s and nothing outside it', (key) => {
    for (const node of numbers().filter((n) => n.key === key)) {
      const s = node.schema as z.ZodType;
      const [lo, hi] = interval(node.schema).replace(/^int /, '').split(', ') as [string, string];
      if (lo !== '(-inf') {
        const low = Number(lo.slice(1));
        expect(s.safeParse(low).success).toBe(lo.startsWith('['));
        expect(s.safeParse(low - 1).success).toBe(false);
      }
      if (hi !== 'inf)') {
        const high = Number(hi.slice(0, -1));
        expect(s.safeParse(high).success).toBe(hi.endsWith(']'));
        expect(s.safeParse(high + 1).success).toBe(false);
      }
    }
  });

  it('every count takes 0 and refuses -1', () => {
    const counts = numbers().filter((n) => interval(n.schema) === COUNT);
    const wrong = counts.filter(
      (n) =>
        !(n.schema as z.ZodType).safeParse(0).success ||
        (n.schema as z.ZodType).safeParse(-1).success,
    );
    expect(wrong.map((n) => n.key)).toEqual([]);
  });
});

// ── Code the screens will bundle ───────────────────────────────────────────────────────────────

function sourceFiles(dir: URL): URL[] {
  return readdirSync(dir).flatMap((name) => {
    const url = new URL(name, dir);
    if (statSync(url).isDirectory()) return sourceFiles(new URL(`${name}/`, dir));
    return name.endsWith('.ts') && !name.endsWith('.test.ts') ? [url] : [];
  });
}

describe('code the screens will bundle', () => {
  it('no source file in the types package uses a regex lookbehind, which Safari before 16.4 cannot parse', () => {
    // Node parses a lookbehind, so no behaviour test would notice one; an old browser fails to load
    // the whole chunk. Test files are excluded: they never ship.
    const found = sourceFiles(new URL('../', import.meta.url)).flatMap((url) => {
      const src = readFileSync(url, 'utf8');
      return [...src.matchAll(/\(\?<[=!]/g)].map(
        (m) => `${url.pathname.split('/src/')[1]}:${src.slice(0, m.index).split('\n').length}`,
      );
    });
    expect(found).toEqual([]);
  });
});

// ── Shapes and definitions ─────────────────────────────────────────────────────────────────────

describe('shapes and definitions', () => {
  it('a rule body reads a read-only view: writing to the value it checks throws', () => {
    const shape = z.strictObject({ a: z.string(), b: z.array(z.strictObject({ c: z.string() })) });
    const writes: Record<string, (v: { a: string; b: { c: string }[] }) => void> = {
      'set a field': (v) => void (v.a = 'x'),
      'set a nested field': (v) => void (v.b[0]!.c = 'x'),
      'push to an array': (v) => void v.b.push({ c: 'x' }),
      'delete a field': (v) => void delete (v as Partial<typeof v>).a,
      'freeze it': (v) => void Object.freeze(v),
      'write through a property descriptor': (v) =>
        void ((Object.getOwnPropertyDescriptor(v, 'b')!.value as { c: string }[])[0]!.c = 'x'),
      'push through all the descriptors': (v) =>
        void (Object.getOwnPropertyDescriptors(v).b.value as { c: string }[]).push({ c: 'x' }),
    };
    const input = { a: 'a', b: [{ c: 'c' }] };
    for (const [name, write] of Object.entries(writes)) {
      const schema = shape.check(rules((v) => write(v)));
      expect(() => schema.parse(structuredClone(input)), name).toThrow(TypeError);
    }
    const reads = shape.check(rules((v) => void [v.a, v.b.map((x) => x.c), Object.keys(v)]));
    expect(reads.parse(structuredClone(input))).toStrictEqual(input);
  });

  it('a withheld access range may be a single point', () => {
    const ai = withheldAi()!;
    if (!ai.withheld) throw new Error('the partial check in challenged-site must be withheld');
    const min = ai.access_range!.min;
    const point = {
      ...ai,
      access_range: { min, max: min },
      components: {
        ...ai.components,
        access: { ...ai.components.access, range: { min, max: min } },
      },
    };
    expect(AiReadabilitySchema.safeParse(point).success).toBe(true);
  });

  it('annual billing (12 months) is accepted, as well as monthly', () => {
    expect(AccountSchema.safeParse({ ...northwind(), billing_period_months: 12 }).success).toBe(
      true,
    );
    expect(AccountSchema.safeParse({ ...northwind(), billing_period_months: 1 }).success).toBe(
      true,
    );
  });

  it('a total within rounding (0.005) of its components is accepted', () => {
    const ai = finished().ai_readability!;
    if (ai.withheld) throw new Error('the finished check in bad-site must be graded');
    const total = ai.total <= 99.99 ? ai.total + 0.005 : ai.total - 0.005;
    expect(AiReadabilitySchema.safeParse({ ...ai, total }).success).toBe(true);
  });

  it('crawled text is refused exactly when it is not well-formed UTF-16, over every short string', () => {
    // Every string of up to four code units over plain text and the edges of both surrogate ranges,
    // against the runtime's own String.prototype.isWellFormed as the independent answer.
    const alphabet = ['a', '\ud800', '\udbff', '\udc00', '\udfff'];
    let strings = [''];
    const all: string[] = [''];
    for (let n = 1; n <= 4; n++) {
      strings = strings.flatMap((prefix) => alphabet.map((c) => prefix + c));
      all.push(...strings);
    }
    const text = crawledText(64);
    const wellFormed = (s: string) => (s as string & { isWellFormed(): boolean }).isWellFormed();
    const disagree = all.filter((s) => text.safeParse(s).success !== wellFormed(s));
    expect(all.length).toBe(781);
    expect(disagree.map((s) => JSON.stringify(s))).toEqual([]);
  });

  it('"measured" for I4 is exactly the owner-approved definition', () => {
    expect([...UNMEASURED_VERDICTS].sort()).toEqual(['edge_blocks_automation', 'not_measured']);
  });

  it('an access component above 40 is rejected', () => {
    const g = copy(finished().ai_readability!) as { components: { access: { score: number } } };
    g.components.access.score = 41;
    expect(AiReadabilitySchema.safeParse(g).success).toBe(false);
  });

  it('the quotable component is always flagged heuristic', () => {
    const g = copy(finished().ai_readability!) as {
      components: { quotable: { heuristic: boolean } };
    };
    g.components.quotable.heuristic = false;
    expect(AiReadabilitySchema.safeParse(g).success).toBe(false);
  });

  it('an effect is always labelled an estimate', () => {
    const effect = fixNumbered(bad, 'open').effect;
    expect(EffectSchema.safeParse({ ...effect, estimate: false }).success).toBe(false);
  });

  it('marked_done may come from an audit nobody kept (no seat), but must say so', () => {
    const marked = copy(bad.fix_events.find((e) => e.kind === 'marked_done')!);
    expect(FixEventSchema.safeParse({ ...marked, by_seat_id: null }).success).toBe(true);
    const missing = { ...marked } as Record<string, unknown>;
    delete missing.by_seat_id;
    expect(FixEventSchema.safeParse(missing).success).toBe(false);
  });

  it('a fix event kind outside the lifecycle is rejected', () => {
    const marked = copy(bad.fix_events[0]!);
    expect(FixEventSchema.safeParse({ ...marked, kind: 'deleted' }).success).toBe(false);
  });

  it('an empty state history is an error, not an exception', () => {
    const empty = () => ({ ...copy(bad.accounts[0]!), state_history: [] });
    expect(() => AccountSchema.safeParse(empty())).not.toThrow();
    expect(AccountSchema.safeParse(empty()).success).toBe(false);
  });

  it('history order is by instant, whatever the fractional-second precision', () => {
    const a = northwind();
    const first = a.state_history[0]!.since; // "...T15:00:00Z"
    a.state_history[1]!.since = first.replace('Z', '.500Z');
    expect(TimestampSchema.safeParse(a.state_history[1]!.since).success).toBe(true);
    expect(AccountSchema.safeParse(a).success).toBe(true);
    a.state_history[0]!.since = first.replace(':00Z', ':00.900Z');
    expect(AccountSchema.safeParse(a).success).toBe(false);
  });

  it('accepts IANA zones, including Etc/GMT+5 and UTC', () => {
    const zone = (timezone: string) =>
      AccountSchema.safeParse({ ...copy(bad.accounts[0]!), timezone }).success;
    expect(zone('Etc/GMT+5')).toBe(true);
    expect(zone('UTC')).toBe(true);
    expect(zone('America/Indiana/Indianapolis')).toBe(true);
  });

  it('a new agency on day 1 has a name and nothing else set yet', () => {
    const fresh = kestrel();
    expect(fresh.branding).toMatchObject({ portal_domain: null, sender_email: null, dns: null });
    expect(fresh.agency_trial_consent).not.toBeNull();
  });

  it('an agency logo is served over https', () => {
    const branding = { ...northwind().branding!, logo_url: 'http://audits.example/logo.svg' };
    expect(AgencyBrandingSchema.safeParse(branding).success).toBe(false);
  });

  it('an API key prefix cannot hold a whole key', () => {
    const a = northwind();
    a.api_keys[0]!.prefix = 'cm_ro_0123456789abcdef';
    expect(AccountSchema.safeParse(a).success).toBe(false);
  });

  it('a complete registry entry parses, and one whose page could not be fetched has as_of null', () => {
    expect(CrawlerRegistryEntrySchema.safeParse(registryEntry()).success).toBe(true);
    const unfetched = { ...registryEntry(), as_of: null };
    expect(CrawlerRegistryEntrySchema.safeParse(unfetched).success).toBe(true);
  });
});

describe('strict objects', () => {
  it('rejects an unknown key', () => {
    expect(CheckSchema.safeParse({ ...finished(), extra: 1 }).success).toBe(false);
  });

  it('rejects a __proto__ key carried in JSON, so a parsed record never holds one', () => {
    // From zod 4.5.0 a strict object rejects an own "__proto__" key as unrecognized, as it does a
    // constructor key below; 4.4 stripped it. The contract test guards the fixtures themselves.
    const json = JSON.stringify(finished()).replace(/^\{/, '{"__proto__":{"status":"failed"},');
    const result = CheckSchema.safeParse(JSON.parse(json));
    expect(result.success).toBe(false);
    expect(result.error!.issues).toContainEqual(
      expect.objectContaining({ code: 'unrecognized_keys', keys: ['__proto__'] }),
    );
  });

  it('rejects a constructor key', () => {
    expect(CheckSchema.safeParse({ ...finished(), constructor: 1 }).success).toBe(false);
  });
});

describe('CC-12b contract additions', () => {
  it('the page facts accept what a worker row records: a chain, a loop, a declared canonical, alternates', () => {
    const page = pageWith({
      final_url: 'https://example-outfitter.com/c',
      redirect: {
        hops: [hop(301), { ...hop(308), from: 'https://example-outfitter.com/b', location: null }],
        loop: true,
      },
      canonical_declared: { href: '../c?x=1', url: 'https://example-outfitter.com/c?x=1' },
      hreflang: {
        links: [{ hreflang: 'en-GB', href: 'https://example-outfitter.com/uk/c' }],
        complete: false,
      },
      content_simhash: null,
      links_read: false,
      robots_search: [{ ua: 'Bingbot', verdict: 'not_measured' }],
    });
    expect(PageResultSchema.safeParse(page).success).toBe(true);
  });

  it('a declared canonical that does not resolve keeps its href, and a page declaring none has neither', () => {
    for (const canonical_declared of [
      { href: 'javascript:void(0)', url: null },
      { href: null, url: null },
    ]) {
      expect(PageResultSchema.safeParse(pageWith({ canonical_declared })).success).toBe(true);
    }
  });

  it('a seventh redirect hop is over the cap', () => {
    const hops = Array.from({ length: 7 }, () => hop(301));
    expect(PageResultSchema.safeParse(pageWith({ redirect: { hops, loop: false } })).success).toBe(
      false,
    );
  });

  it('a gone page is a 404 or a 410', () => {
    expect(PageGoneSchema.safeParse({ status_code: 404 }).success).toBe(true);
    expect(PageGoneSchema.safeParse({ status_code: 410 }).success).toBe(true);
  });

  it('an open, reopened or resolved fix may record indeterminate; each status refuses the others', () => {
    expect(LAST_STATE_FOR_STATUS).toEqual({
      open: ['detected', 'indeterminate'],
      reopened: ['detected', 'indeterminate'],
      verified_resolved: ['not_detected', 'indeterminate'],
      unable_to_verify: ['indeterminate'],
    });
    for (const status of ['open', 'reopened', 'verified_resolved'] as const) {
      const f = fixNumbered(bad, status);
      expect(FixSchema.safeParse({ ...f, last_state: 'indeterminate' }).success, status).toBe(true);
    }
    const gone = {
      ...fixNumbered(bad, 'open'),
      last_state: 'indeterminate',
      gone: { status_code: 410 },
    };
    expect(FixSchema.safeParse(gone).success).toBe(true);
  });

  it('a packet may carry its body for another framework of the switch', () => {
    const f = fixNumbered(bad, 'open');
    const body = bodyOf(f.packet!);
    const other = f.packet!.frameworks.find((x) => x !== f.packet!.framework)!;
    f.packet!.packets = [{ ...body, framework: other }];
    expect(FixSchema.safeParse(f).success).toBe(true);
  });

  it('a request line is GET over HTTP/1.1, or not recorded', () => {
    const t = copy(bad.access_tests[0]!);
    expect(AccessTestSchema.safeParse({ ...t, method: 'HEAD' }).success).toBe(false);
    expect(AccessTestSchema.safeParse({ ...t, http_version: '2' }).success).toBe(false);
    expect(AccessTestSchema.safeParse({ ...t, method: null, http_version: null }).success).toBe(
      true,
    );
  });
});

describe('a Technical SEO grade refused because the site refused the crawl (S-631)', () => {
  const given = () => finished().technical_seo!;
  const EMPTY = { score: null, grade: null, site_structure_score: null };
  const refusedFor = (...triggers: string[]) => ({
    ...given(),
    ...EMPTY,
    refusal: { ...given().refusal, refused: true, triggers },
  });
  const issues = (t: unknown) => [
    ...(TechnicalSeoSchema.safeParse(t).error?.issues ?? []),
    ...(CheckSchema.safeParse({ ...finished(), technical_seo: t }).error?.issues ?? []),
  ];

  it('a grade without the reason parses, and is shown as it is stored', () => {
    const t = given();
    expect(t.refusal.triggers).not.toContain('crawl_refused');
    expect(issues(t)).toEqual([]);
    expect(technicalSeoShown(t)).toBe(t);
    expect(t.grade).not.toBeNull();
  });

  it('a grade with the reason parses, alone or beside another, and shows nothing', () => {
    for (const t of [refusedFor('crawl_refused'), refusedFor('nothing_read', 'crawl_refused')]) {
      expect(issues(t)).toEqual([]);
      expect(seoCrawlRefused(t)).toBe(true);
      expect(technicalSeoShown(TechnicalSeoSchema.parse(t))).toMatchObject(EMPTY);
    }
  });

  it('a structure sub-score stored beside the reason is not shown; beside another reason it is', () => {
    const shown = (trigger: string) =>
      technicalSeoShown({ ...refusedFor(trigger), site_structure_score: 68 })!.site_structure_score;
    expect(shown('crawl_refused')).toBeNull();
    expect(shown('nothing_read')).toBe(68);
  });

  it('the reason counts only among the triggers, and a value without a refusal has none', () => {
    const t = given();
    const listed = { ...t, refusal: { ...t.refusal, unevaluable: ['crawl_refused' as const] } };
    expect(technicalSeoShown(listed)).toBe(listed);
    for (const x of [null, undefined, {}, { refusal: {} }]) expect(seoCrawlRefused(x)).toBe(false);
    expect(technicalSeoShown(null)).toBeNull();
  });

  it('rejects a score beside the reason, and a reason the contract does not name', () => {
    expect(issues({ ...refusedFor('crawl_refused'), score: 70.8, grade: 'B-' })).not.toEqual([]);
    expect(issues(refusedFor('crawl_blocked'))).not.toEqual([]);
  });

  it.each(['withheld', 'withheld_reasons', 'hidden'])('rejects %s as an unknown key', (key) => {
    for (const t of [given(), refusedFor('crawl_refused')]) {
      const found = issues({ ...t, [key]: true });
      expect(found).toHaveLength(2);
      for (const i of found) expect(i).toMatchObject({ code: 'unrecognized_keys', keys: [key] });
    }
  });
});

describe('a change row read before its new fields and subjects are written (S-631)', () => {
  const row = () => changeOf(bad, 'opened');
  const ADDED = {
    source: 'look',
    about_host: 'rival.example',
    evidence: { class: 'declared', pointer: '/robots.txt' },
    before: ['Disallow: /cart'],
    after: ['Disallow: /', ''],
    incident_id: '11111111-1111-4111-8111-111111111111',
    look_id: '22222222-2222-4222-8222-222222222222',
  };

  it('parses to itself with none of the new fields', () => {
    for (const key of Object.keys(ADDED)) expect(row()).not.toHaveProperty(key);
    expect(ChangeSchema.parse(row())).toStrictEqual(row());
  });

  it('parses to itself with the new fields, each given or null', () => {
    const nulls = Object.fromEntries(Object.keys(ADDED).map((k) => [k, null]));
    for (const fields of [ADDED, nulls]) {
      expect(ChangeSchema.parse({ ...row(), ...fields })).toStrictEqual({ ...row(), ...fields });
    }
  });

  it.each<[string, Record<string, unknown>]>([
    ['evidence as a string', { evidence: 'GET / answered 403' }],
    ['evidence of no known class', { evidence: { class: 'guessed', pointer: '/' } }],
    ['evidence with an empty pointer', { evidence: { class: 'declared', pointer: '' } }],
    ['evidence with no pointer', { evidence: { class: 'declared' } }],
    ['evidence with another key', { evidence: { class: 'declared', pointer: '/', url: '/' } }],
    ['before as a string', { before: 'allowed' }],
    ['after as a string', { after: 'blocked' }],
    ['a line that is no string', { before: [null] }],
  ])('rejects %s', (_what, fields) => {
    expect(ChangeSchema.safeParse({ ...row(), ...ADDED, ...fields }).success).toBe(false);
  });

  it('parses with check_id null, and not without it', () => {
    expect(ChangeSchema.parse({ ...row(), check_id: null }).check_id).toBeNull();
    expect(ChangeSchema.safeParse({ ...row(), check_id: undefined }).success).toBe(false);
  });

  it.each(['page_state', 'rival_access', 'rival_text', 'rival_pages'])(
    'parses with the subject %s',
    (subject) => {
      expect(ChangeSchema.parse({ ...row(), subject }).subject).toBe(subject);
    },
  );

  it('rejects an unknown key, with the new fields and without them', () => {
    for (const r of [row(), { ...row(), ...ADDED }]) {
      expect(ChangeSchema.safeParse({ ...r, about_page: '/' }).error!.issues).toEqual([
        expect.objectContaining({ code: 'unrecognized_keys', keys: ['about_page'] }),
      ]);
    }
  });
});

describe("a check's full render record (row 17, CTO note 103)", () => {
  const withFull = (full: unknown) => {
    const c = finished();
    return { ...c, without_js: { ...c.without_js!, full_render: full } };
  };

  it('parses without it, as a check that ran no full render', () => {
    expect('full_render' in finished().without_js!).toBe(false);
  });

  it.each([
    [{ planned: 0, rendered: 0, not_rendered: [] }],
    [{ planned: 37, rendered: 37, not_rendered: [] }],
    [{ planned: 37, rendered: 0, not_rendered: [{ reason: 'measure_failed', pages: 37 }] }],
    // CTO note 116: the function failed after its plan, and before it.
    [
      {
        planned: 37,
        rendered: 0,
        not_rendered: [{ reason: 'phase_threw', pages: 37 }],
        failed: true,
      },
    ],
    [{ planned: 0, rendered: 0, not_rendered: [], failed: true }],
    [
      {
        planned: 5,
        rendered: 2,
        not_rendered: [
          { reason: 'challenged', pages: 2 },
          { reason: 'out_of_time', pages: 1 },
        ],
      },
    ],
  ])('parses with %j', (full) => {
    expect(CheckSchema.safeParse(withFull(full)).success).toBe(true);
  });

  it.each([
    ['counts that are not the plan', { planned: 3, rendered: 1, not_rendered: [] }],
    [
      'a reason twice',
      {
        planned: 2,
        rendered: 0,
        not_rendered: [
          { reason: 'challenged', pages: 1 },
          { reason: 'challenged', pages: 1 },
        ],
      },
    ],
    [
      'a reason with no pages',
      { planned: 0, rendered: 0, not_rendered: [{ reason: 'x', pages: 0 }] },
    ],
    [
      'a reason that is not a code',
      { planned: 1, rendered: 0, not_rendered: [{ reason: 'Bad <b>', pages: 1 }] },
    ],
    ['an unknown field', { planned: 0, rendered: 0, not_rendered: [], urls: [] }],
    [
      'a failed full render that rendered pages',
      { planned: 3, rendered: 3, not_rendered: [], failed: true },
    ],
    ['failed false', { planned: 0, rendered: 0, not_rendered: [], failed: false }],
  ])('refuses %s', (_name, full) => {
    expect(CheckSchema.safeParse(withFull(full)).success).toBe(false);
  });
});

describe("a check's count of pages read at the render cap (CTO notes 040.2 and 044.4)", () => {
  const withCap = (cap: unknown) => {
    const c = finished();
    return { ...c, without_js: { ...c.without_js!, reached_render_cap: cap } };
  };

  it('parses without it, as a check stored before it was recorded', () => {
    const c = finished();
    expect(c.without_js).not.toBeNull();
    expect('reached_render_cap' in c.without_js!).toBe(false);
    expect(CheckSchema.safeParse(c).success).toBe(true);
  });

  it.each([
    [{ pages: 0, of: 0, cap_ms: 5000 }],
    [{ pages: 0, of: 8, cap_ms: 5000 }],
    [{ pages: 2, of: 8, cap_ms: 5000 }],
    [{ pages: 8, of: 8, cap_ms: 15000 }],
  ])('parses with %j', (cap) => {
    expect(CheckSchema.safeParse(withCap(cap)).success).toBe(true);
  });

  it.each([
    [{ pages: 2, cap_ms: 5000 }],
    [{ pages: 2, of: 8 }],
    [{ pages: 2, of: 8, cap_ms: 0 }],
    [{ pages: -1, of: 8, cap_ms: 5000 }],
    [{ pages: 1.5, of: 8, cap_ms: 5000 }],
    [{ pages: 2, of: 8, cap_ms: 5000, sides: ['rendered'] }],
    [null],
  ])('refuses %j', (cap) => {
    expect(CheckSchema.safeParse(withCap(cap)).success).toBe(false);
  });
});

describe("a check's Readable sample at the Readable-point grade version (CTO note 058)", () => {
  const sample = {
    measured_pages: 6,
    graded_pages: 15,
    groups_measured: 2,
    groups_total: 3,
    covered_pages: 9,
    below_floor: { coverage: false, renders: false, large_group: false },
    large_groups: [],
  };
  const withSample = (readable: unknown) => {
    const c = finished();
    return { ...c, without_js: { ...c.without_js!, readable } };
  };

  it('parses without it, as every check at another grade version', () => {
    const c = finished();
    expect('readable' in c.without_js!).toBe(false);
    expect(CheckSchema.safeParse(c).success).toBe(true);
  });

  it.each([
    [sample],
    [{ ...sample, below_floor: { coverage: true, renders: true, large_group: true } }],
    [
      {
        ...sample,
        below_floor: { coverage: false, renders: false, large_group: true },
        large_groups: [{ key: '/products/{slug}', pages: 142, measured: 1 }],
      },
    ],
    [{ ...sample, measured_pages: 0, groups_measured: 0, covered_pages: 0 }],
  ])('parses with %j', (readable) => {
    expect(CheckSchema.safeParse(withSample(readable)).success).toBe(true);
  });

  it.each([
    [{ ...sample, below_floor: ['coverage'] }],
    [{ ...sample, below_floor: { coverage: false } }],
    [{ ...sample, below_floor: { coverage: false, renders: false } }],
    [{ ...sample, large_groups: [{ key: 'products', pages: 1, measured: 0 }] }],
    [{ ...sample, large_groups: [{ key: '/p', pages: 1 }] }],
    [{ ...sample, measured_pages: -1 }],
    [{ ...sample, groups_total: 1.5 }],
    [{ ...sample, share: 0.6 }],
    [null],
  ])('refuses %j', (readable) => {
    expect(CheckSchema.safeParse(withSample(readable)).success).toBe(false);
  });
});

describe('CC-17 contract additions', () => {
  it('a grade withheld for Readable alone keeps a measured Access score, with no access_range', () => {
    const g = withheldAi() as { components: Record<string, object> };
    const readableOnly = {
      ...g,
      withheld_reasons: ['readable_unmeasured'],
      access_range: null,
      components: {
        ...g.components,
        access: { score: 30, max: 40, heuristic: false, range: null },
        readable: { score: null, max: 30, heuristic: false, range: { min: 0, max: 30 } },
      },
    };
    expect(AiReadabilitySchema.safeParse(readableOnly).success).toBe(true);
  });

  it('a withheld grade may name several reasons, each with an unmeasured component', () => {
    const g = withheldAi() as { components: Record<string, { max: number; heuristic: boolean }> };
    const unmeasured = (max: number, heuristic: boolean) => ({
      score: null,
      max,
      heuristic,
      range: { min: 0, max },
    });
    const all = {
      ...g,
      withheld_reasons: [
        'too_few_crawlers_measured',
        'readable_unmeasured',
        'quotable_unmeasured',
        'signals_unmeasured',
      ],
      access_range: { min: 0, max: 40 },
      components: {
        access: unmeasured(40, false),
        readable: unmeasured(30, false),
        quotable: unmeasured(20, true),
        signals: unmeasured(10, false),
      },
    };
    expect(AiReadabilitySchema.safeParse(all).success).toBe(true);
  });

  it('a given grade may not carry a range on any component', () => {
    const g = finished().ai_readability as { components: Record<string, object> };
    const ranged = {
      ...g,
      components: {
        ...g.components,
        signals: { score: 10, max: 10, heuristic: false, range: { min: 0, max: 10 } },
      },
    };
    expect(AiReadabilitySchema.safeParse(ranged).success).toBe(false);
  });

  const waiting = (pending: unknown[]) => ({
    technical_seo: 0,
    technical_seo_pending_on: [],
    ai_readability: null,
    ai_readability_pending_on: pending,
    absorbed_by: null,
    estimate: true,
  });

  it('an AI effect not yet estimated may wait on a reason, on fixes, or on both', () => {
    for (const pending of [
      ['readable_unmeasured'],
      ['0f1e000000000001', 'too_few_crawlers_measured'],
      WithheldReasonSchema.options,
    ]) {
      expect(EffectSchema.safeParse(waiting(pending)).success, String(pending)).toBe(true);
    }
  });

  it('a refused grade: Technical SEO not estimated, waiting on grade_refused, with the AI effect as it is', () => {
    const e = {
      ...waiting(['readable_unmeasured']),
      technical_seo: null,
      technical_seo_pending_on: ['grade_refused'],
    };
    expect(EffectSchema.safeParse(e).success).toBe(true);
    expect(
      EffectSchema.safeParse({ ...e, technical_seo_pending_on: ['readable_unmeasured'] }).success,
    ).toBe(false);
  });

  it('an absorbed fix names the number of the fix that took its effect, at zero or below', () => {
    for (const technical_seo of [0, -0.26]) {
      const e = { ...waiting(['readable_unmeasured']), technical_seo, absorbed_by: 3 };
      expect(EffectSchema.safeParse(e).success, String(technical_seo)).toBe(true);
    }
    expect(
      EffectSchema.safeParse({ ...waiting(['readable_unmeasured']), absorbed_by: 0 }).success,
    ).toBe(false);
  });

  it('Access scored from one crawler, the rest disallowed by robots.txt, is a scored component', () => {
    const g = withheldAi() as { components: Record<string, object> };
    const one = {
      ...g,
      withheld_reasons: ['readable_unmeasured'],
      access_range: null,
      scored_from_fewer_crawlers: 1,
      components: {
        ...g.components,
        access: { score: 40, max: 40, heuristic: false, range: null },
        readable: { score: null, max: 30, heuristic: false, range: { min: 0, max: 30 } },
      },
    };
    expect(AiReadabilitySchema.safeParse(one).success).toBe(true);
  });

  it('a waiting entry that is neither a fingerprint nor a reason is refused', () => {
    for (const entry of ['readable', '0F1E000000000001', '0f1e00000000001', '']) {
      expect(EffectSchema.safeParse(waiting([entry])).success, entry).toBe(false);
    }
  });
});

describe('S-511: a check whose crawl stopped at its page cap', () => {
  const atCap = (
    c: ReturnType<typeof check>,
    jobs: { crawl: boolean; crawler_tests: boolean },
  ) => ({
    ...c,
    coverage: {
      ...c.coverage!,
      jobs,
      stopped: { page_cap: 500, at_cap: true, time_ran_out: false, site_stopped: false },
    },
  });

  it('parses partial with both jobs done, and with its crawler tests not done', () => {
    for (const crawler_tests of [true, false]) {
      const c = atCap(partial(), { crawl: true, crawler_tests });
      expect(CheckSchema.safeParse(c).error?.issues).toBeUndefined();
    }
  });

  it('parses finished, as a check of exactly its cap’s pages and one stored before this are', () => {
    const c = atCap(finished(), { crawl: true, crawler_tests: true });
    expect(CheckSchema.safeParse(c).error?.issues).toBeUndefined();
  });

  it('does not parse finished with a job not done', () => {
    const c = atCap(finished(), { crawl: true, crawler_tests: false });
    expect(CheckSchema.safeParse(c).success).toBe(false);
  });

  it('parses partial with both jobs done when the cap was met with fewer pages fetched (S-610)', () => {
    const c = partial();
    const met = (page_cap: number) => ({
      ...c,
      coverage: {
        ...c.coverage!,
        jobs: { crawl: true, crawler_tests: true },
        stopped: { page_cap, at_cap: false, time_ran_out: false, site_stopped: false },
      },
    });
    const found = c.coverage!.pages_discovered;
    expect(CheckSchema.safeParse(met(found - 1)).error?.issues).toBeUndefined();
    expect(CheckSchema.safeParse(met(found)).success).toBe(false);
  });
});

describe('S-610: the six-429 stop, and the name it had before', () => {
  const finding = (reason: string) => ({
    kind: 'site_stopped',
    site: 'refuses.test',
    reason,
    at: '2026-12-02T10:00:00Z',
    until: '2026-12-02T10:10:00Z',
    requests_refused: true,
  });

  it('reads a finding under either name as the same stop', () => {
    for (const reason of ['six_consecutive_429_responses', 'three_429_responses'] as const) {
      expect(FindingSchema.safeParse(finding(reason)).success, reason).toBe(true);
      expect(isRefusalStop(reason), reason).toBe(true);
      expect(readStopReason(reason), reason).toBe('six_consecutive_429_responses');
    }
  });

  it('accepts a name it does not know, as an unknown stop and not the six-429 one', () => {
    for (const reason of ['six_429_responses', 'connection_resets', 'toString', '']) {
      expect(FindingSchema.safeParse(finding(reason)).success, reason).toBe(true);
      expect(isRefusalStop(reason), reason).toBe(false);
      expect(readStopReason(reason), reason).toBe('unknown');
    }
    expect(FindingSchema.safeParse({ ...finding(''), reason: null }).success).toBe(false);
  });

  it('a stop for challenged pages is not that stop', () => {
    expect(isRefusalStop('four_consecutive_challenged_pages')).toBe(false);
    expect(readStopReason('four_consecutive_challenged_pages')).toBe(
      'four_consecutive_challenged_pages',
    );
  });
});

describe('R1: a deferred check keeps what it had done', () => {
  const deferred = () => check(challenged, 'deferred');

  it('parses a deferred check that started, with its progress', () => {
    const c = deferred();
    const r = CheckSchema.safeParse({
      ...c,
      started_at: c.queued_at,
      progress: running().progress,
    });
    expect(r.success, JSON.stringify(r.error?.issues)).toBe(true);
  });

  it('parses a deferred check that started, without progress', () => {
    const c = deferred();
    expect(CheckSchema.safeParse({ ...c, started_at: c.queued_at }).success).toBe(true);
  });

  it('parses a deferred check that never started, as before', () => {
    expect(CheckSchema.safeParse(deferred()).success).toBe(true);
  });
});
