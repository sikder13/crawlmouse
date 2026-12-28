/**
 * Check: one audit of one site at one moment, and everything the audit screens read from it.
 *
 * Counts that the engine computes once over the whole crawl (links, orphans, depth, hub share) are
 * stored here. Values a screen can compute from other fields (means, "−2 since Thu", "2 of 6") are not.
 */
import { z } from 'zod';
import {
  CountSchema,
  crawledText,
  HostSchema,
  HttpStatusSchema,
  HttpUrlSchema,
  IdSchema,
  instant,
  ScoreSchema,
  ShareSchema,
  TemplateKeySchema,
  TimestampSchema,
} from './common.js';
import {
  AccessCauseSchema,
  CheckPhaseSchema,
  CheckStatusSchema,
  CheckTriggerSchema,
  CmsNameSchema,
  ConfidenceSchema,
  ContentCheckSchema,
  ContentScoreWithheldSchema,
  CrawlerGroupSchema,
  DetectionStateSchema,
  EvidenceClassSchema,
  GradeLetterSchema,
  PacketFrameworkSchema,
  PageKindSchema,
  RecommendationClassSchema,
  RobotsTxtStateSchema,
  SampleMethodSchema,
  SignalKindSchema,
  StepStateSchema,
  VerdictSchema,
} from './enums.js';
import { AiReadabilitySchema, TechnicalSeoSchema } from './grades.js';
import { rules } from './rules.js';

/** The most URLs a list of `coverage.indexing` keeps; its `count` is the whole list's. */
export const MAX_INDEXING_URLS = 10;

const IndexingUrlsSchema = z.strictObject({
  count: CountSchema,
  urls: z.array(HttpUrlSchema).max(MAX_INDEXING_URLS),
});

export const CoverageSchema = z
  .strictObject({
    pages_discovered: CountSchema,
    pages_crawled: CountSchema,
    /** Pages fetched as each AI crawler: at most `sample_strategy.max_pages`, chosen by the engine across the templates (FACTS I1). */
    pages_sampled: CountSchema,
    templates: z.array(
      z.strictObject({
        template_key: TemplateKeySchema,
        label: z.string().min(1),
        pages: CountSchema,
      }),
    ),
    sample_strategy: z.strictObject({ method: SampleMethodSchema, max_pages: z.int().min(1) }),
    /** v1 coverage accounting: the graded population, and what was excluded from it and why. */
    gradeable: CountSchema,
    excluded: z.array(z.strictObject({ kind: PageKindSchema, count: CountSchema })),
    /**
     * Discovered URLs that robots.txt disallows for our crawler and for every search engine: not part
     * of the crawlable site, so neither fetched nor counted as missed.
     */
    excluded_by_robots: CountSchema,
    /**
     * Why the crawl ended, with the page cap it ran under (inbox 082, 084), so a result can say "this
     * plan reads up to N pages" or "the crawl's time ran out" from the record:
     * - `at_cap`: the pages fetched reached the page cap (a check stored before S-610 counted every URL
     *   asked for, fetched or not);
     * - `time_ran_out`: the time plan ended the crawl with URLs left to ask, or a batch's time budget
     *   ran out;
     * - `site_stopped`: the site stopped the crawl (429s or challenges);
     * - `refused`: it was six 429s in a row that ended the crawl (`six_consecutive_429_responses`), and
     *   then `time_ran_out` is false. Absent on any other check, and on one stored before S-610;
     * - `unknown_stop`: the crawl ended with URLs left at a stop whose reason this build does not know
     *   (`readStopReason`), so a screen says only that the site stopped it. Absent on any other check.
     * All false: the crawl read everything it found, or another limit ended it. Null where nothing is
     * known: a check stored before this was kept is read with `stopped: null`, and no reason is shown.
     */
    stopped: z
      .strictObject({
        page_cap: CountSchema,
        at_cap: z.boolean(),
        time_ran_out: z.boolean(),
        site_stopped: z.boolean(),
        refused: z.literal(true).optional(),
        unknown_stop: z.literal(true).optional(),
      })
      .nullable(),
    /**
     * Whether each job of the check finished (owner rule R3): the crawl, and the crawler tests. A
     * finished check's both did; a partial check's did not both, unless its crawl stopped at the page
     * cap (`stoppedAtPageCap`), which leaves pages unread and no job unfinished. Changes are compared only where the
     * job that measures them finished on both checks, so a screen names the job of what it did not
     * compare. Null where nothing is known: a check stored before this was kept.
     */
    jobs: z.strictObject({ crawl: z.boolean(), crawler_tests: z.boolean() }).nullable(),
    /**
     * The pages that answered 200 as HTML with more distinct links (`links_out`) than the record
     * holds from them, counted when the check was built (e1 note 031). A screen that shows the links
     * figure reads it here rather than the whole link graph. Null where it was not counted: a check
     * stored before this was kept, whose screens count it from the edges.
     */
    links_not_all_held: CountSchema.nullable(),
    /**
     * What the crawl read about indexing that no PageResult keeps (issue #532). Each list is its count
     * and the first MAX_INDEXING_URLS of its URLs, the homepage first, then by URL:
     * - `sitemap_urls`: the sitemap URLs on the site's own host that the crawl was given;
     * - `sitemap_disallowed`: of those, the ones robots.txt kept our crawler from, so they have no
     *   PageResult, and disallows for a search engine;
     * - `noindex_read`: of the homepage and the sitemap URLs that answered 200 at their own address,
     *   how many had their noindex read; `noindex_listed`: those that ask not to be indexed.
     * Absent on a check stored before this was recorded.
     */
    indexing: z
      .strictObject({
        sitemap_urls: CountSchema,
        sitemap_disallowed: IndexingUrlsSchema,
        noindex_read: CountSchema,
        noindex_listed: IndexingUrlsSchema,
      })
      .optional(),
  })
  .check(
    rules((c, rule) => {
      const excluded = (c.excluded ?? []).reduce((sum, e) => sum + (e?.count ?? 0), 0);
      if (c.gradeable + excluded > c.pages_crawled) rule.fail('coverage_gradeable');
      if (c.pages_crawled > c.pages_discovered) rule.fail('coverage_crawled');
      else if (c.pages_crawled + c.excluded_by_robots > c.pages_discovered) {
        rule.fail('coverage_robots');
      }
      if (c.pages_sampled > c.pages_crawled || c.pages_sampled > c.sample_strategy?.max_pages) {
        rule.fail('coverage_sampled');
      }
    }),
  );

/**
 * Whether the crawl ended at its page cap. `stopped.at_cap` says so when it fetched the cap's worth of
 * pages. A crawl can also meet the cap with fewer fetched, since a URL that failed or that robots.txt
 * disallows takes a place under it: that crawl finished its job and left more URLs found than the cap.
 */
export function stoppedAtPageCap(
  c:
    | {
        pages_discovered?: number;
        stopped?: { at_cap: boolean; page_cap?: number } | null;
        jobs?: { crawl: boolean } | null;
      }
    | null
    | undefined,
): boolean {
  const s = c?.stopped;
  if (!c || !s) return false;
  if (s.at_cap) return true;
  return (
    c.jobs?.crawl === true &&
    c.pages_discovered !== undefined &&
    s.page_cap !== undefined &&
    c.pages_discovered > s.page_cap
  );
}

/** One crawler's result for a check: the row of the crawler matrix. Keys follow the FACTS Developers JSON. */
export const CrawlerResultSchema = z
  .strictObject({
    /** The crawler's registry token, e.g. "GPTBot". */
    ua: z.string().min(1),
    group: CrawlerGroupSchema,
    /** Counts towards AI readability (FACTS I6: the ai_search group). */
    scored: z.boolean(),
    verdict: VerdictSchema,
    evidence_class: EvidenceClassSchema,
    /** The HTTP status that decided the verdict; null when it rests on robots.txt alone. */
    status: HttpStatusSchema.nullable(),
    pages_measured: CountSchema,
    /**
     * Of those, the pages where our request with this crawler's user agent was served. Absent on a row
     * stored before this field existed: `pages_measured` also counts refused and disallowed pages.
     */
    pages_served: CountSchema.optional(),
    cause: AccessCauseSchema.nullable(),
    /** Share of a browser-rendered page's words this crawler can read; null when it read nothing measurable. */
    text_share: ShareSchema.nullable(),
    confidence: ConfidenceSchema,
    by_template: z.array(
      z.strictObject({
        template_key: TemplateKeySchema,
        verdict: VerdictSchema,
        status: HttpStatusSchema.nullable(),
      }),
    ),
  })
  .check(
    rules((r, rule) => {
      rule.exactlyWhen('crawler_scored', r.scored, r.group === 'ai_search');
    }),
  );

/**
 * The verdicts that say nothing about what the crawler gets: we did not measure it, or the site's edge
 * blocked our own requests whoever we said we were. Every other verdict counts as measured (FACTS I4).
 */
export const UNMEASURED_VERDICTS: readonly string[] = ['not_measured', 'edge_blocks_automation'];

/** How many scored crawlers were measured; AI readability is withheld when this is below two. */
export function scoredCrawlersMeasured(
  crawlers: readonly { scored?: boolean; verdict?: string }[],
): number {
  return crawlers.filter(
    (r) =>
      r?.scored === true && r.verdict !== undefined && !UNMEASURED_VERDICTS.includes(r.verdict),
  ).length;
}

export const StructureSchema = z.strictObject({
  internal_links: CountSchema,
  orphan_pages: CountSchema,
  js_only_pages: CountSchema,
  pages_deeper_than_3: CountSchema,
  avg_click_depth: z.number().min(0),
  hubs: CountSchema,
  hub_pagerank_share: ShareSchema,
  generic_anchor_share: ShareSchema,
});

export const ContentSummarySchema = z
  .strictObject({
    /**
     * "Content an answer engine can quote", 0..100, over the checks marked `counted`; null while it
     * cannot be given, and then `score_withheld` says why. The checks are reported either way.
     */
    score: ScoreSchema.nullable(),
    score_withheld: ContentScoreWithheldSchema.nullable(),
    checks: z.array(
      z.strictObject({
        check: ContentCheckSchema,
        /** The check counts toward `score`; a check that does not is reported and scores nothing. */
        counted: z.boolean(),
        /** Templates the check does not apply to are absent ("—" on the screen). */
        by_template: z.array(
          z.strictObject({
            template_key: TemplateKeySchema,
            passing: CountSchema,
            total: CountSchema,
          }),
        ),
      }),
    ),
  })
  .check(
    rules((c, rule) => {
      rule.exactlyWhen(
        'content_score_withheld',
        c.score === null,
        (c.score_withheld ?? null) !== null,
      );
    }),
  );

export const SignalResultSchema = z.strictObject({
  signal: SignalKindSchema,
  state: DetectionStateSchema,
  /** Schema and Content Signals count, five points each (FACTS B5); the rest change nothing yet. */
  counts_toward_grade: z.boolean(),
  /** How strong the case for acting on this signal is. */
  recommendation_class: RecommendationClassSchema,
  /** "Where we looked": what was requested and what came back; it can quote the site, so it is bounded. */
  evidence: crawledText(500, 1),
});

export const StackSchema = z.strictObject({
  frontend: z
    .strictObject({
      name: z.string().min(1),
      /** The front end as the fix packets name it, whatever its spelling; `generic` for any other. */
      framework: PacketFrameworkSchema,
      version: z.string().nullable(),
      router: z.string().nullable(),
      detected_from: z.string().min(1),
    })
    .nullable(),
  backend: z.strictObject({ cms: CmsNameSchema, detected_from: z.string().min(1) }).nullable(),
  edge: z.strictObject({ vendor: z.string().min(1), detected_from: z.string().min(1) }).nullable(),
});

const GradeSummarySchema = z.strictObject({ score: ScoreSchema, grade: GradeLetterSchema });

export const CompetitorSnapshotSchema = z.strictObject({
  host: HostSchema,
  crawlers_with_access: CountSchema,
  crawlers_tested: CountSchema,
  /** Null when the competitor's pages were not rendered, so no share of their text was measured. */
  text_share: ShareSchema.nullable(),
  /** Null: a check stores no JSON-LD types, so whether it marks up products is not known. */
  product_schema: z.boolean().nullable(),
  /** Null when the competitor's Technical SEO grade was refused. */
  technical_seo: GradeSummarySchema.nullable(),
  /** Null when the competitor's AI readability was withheld. Plan gating is applied where it is shown. */
  ai_readability: GradeSummarySchema.nullable(),
  /** Null when the competitor's signals could not be read. */
  signals_present: CountSchema.nullable(),
});

/**
 * One job of a running check (owner rule R2): its state as the steps name theirs (`next` waiting, `now`
 * running, `done`); how much of it is done, of how much when that is known; and when it is expected
 * to finish: the earlier of its time plan's end and what its rate so far gives, null unless running.
 */
export const JobProgressSchema = z
  .strictObject({
    state: StepStateSchema,
    done: CountSchema,
    total: CountSchema.nullable(),
    eta_at: TimestampSchema.nullable(),
    /**
     * While the job runs, its time plan's end: it finishes by then at the latest. Null on a row
     * written before the field (rows.ts fills it) and while the job does not run.
     */
    latest_at: TimestampSchema.nullable(),
  })
  .check(
    rules((j, rule) => {
      if (j.total !== null && j.done > j.total) rule.fail('job_progress_total');
      rule.exactlyWhen('job_progress_eta', j.state === 'now', j.eta_at !== null);
      if (j.latest_at !== null && j.state !== 'now') rule.fail('job_progress_latest');
      if (
        j.latest_at !== null &&
        j.eta_at !== null &&
        Date.parse(j.eta_at) > Date.parse(j.latest_at)
      )
        rule.fail('job_progress_latest');
    }),
  );

export const ProgressSchema = z.strictObject({
  steps: z.array(z.strictObject({ phase: CheckPhaseSchema, state: StepStateSchema })).min(1),
  pages_crawled: CountSchema,
  pages_estimated: CountSchema.nullable(),
  links_found: CountSchema,
  elapsed_ms: CountSchema,
  recent_fetches: z.array(
    z.strictObject({ url: HttpUrlSchema, status: HttpStatusSchema, links: CountSchema }),
  ),
  /**
   * Since when the check has been waiting for a free crawler: the first of the worker's current run
   * of `busy` answers. Null while a batch runs, and before the first post.
   */
  waiting_since: TimestampSchema.nullable(),
  /** The sitemap URLs discovery read; null until discovery has ended. */
  sitemap_urls: CountSchema.nullable(),
  /** What discovery's robots.txt request answered; null until discovery has ended. */
  robots_txt: RobotsTxtStateSchema.nullable(),
  /**
   * Each job of the check as it stands (owner rule R2): the crawl, the crawler tests and the render.
   * Stored with the rest of `progress`, so the running page reads it without the stream. Null where
   * nothing is known: a check stored before this was kept.
   */
  jobs: z
    .strictObject({
      crawl: JobProgressSchema,
      crawler_tests: JobProgressSchema,
      render: JobProgressSchema,
    })
    .nullable(),
});

export const CheckSchema = z
  .strictObject({
    id: IdSchema,
    site_id: IdSchema,
    /** The check immediately before this one on the same site, whatever its status. */
    previous_check_id: IdSchema.nullable(),
    status: CheckStatusSchema,
    trigger: CheckTriggerSchema,
    grade_version: z.string().regex(/^\d+\.\d+\.\d+$/),
    queued_at: TimestampSchema,
    started_at: TimestampSchema.nullable(),
    finished_at: TimestampSchema.nullable(),
    /** When the crawler tests ran ("Tested 25 Oct 2026 at 02:33 UTC"). */
    tested_at: TimestampSchema.nullable(),
    /** An audit nobody kept is visible until this instant; null once an account keeps it. */
    expires_at: TimestampSchema.nullable(),
    deferred_until: TimestampSchema.nullable(),
    failure_reason: z.string().min(1).nullable(),
    /**
     * "Email me the result" on the crawl page (FACTS J7): the emailed link opens the audit read-only
     * until `link_expires_at` (30 days), well past `expires_at`, and does not sign anyone in. The
     * recipient's address is deliberately not here: public reports and the API read Check, so it stays
     * with the email delivery.
     */
    result_email: z
      .strictObject({
        sent_at: TimestampSchema.nullable(),
        link_expires_at: TimestampSchema,
      })
      .nullable(),
    /** Set exactly when the crawl finished (finished or partial); a queued, running, failed or deferred check has none. */
    coverage: CoverageSchema.nullable(),
    technical_seo: TechnicalSeoSchema.nullable(),
    ai_readability: AiReadabilitySchema.nullable(),
    structure: StructureSchema.nullable(),
    without_js: z
      .strictObject({
        site_text_share: ShareSchema,
        /**
         * Of the graded pages with a measurement (`of`), the ones a side of whose render reached the
         * render cap (`pages`): Browser Run reported at least the cap, `cap_ms`, in browser time, so the
         * page may have been read while still loading. It changes no score. Absent on a check stored
         * before it was recorded.
         */
        reached_render_cap: z
          .strictObject({ pages: CountSchema, of: CountSchema, cap_ms: CountSchema.min(1) })
          .optional(),
        /**
         * What Readable was measured on, for a check graded at the Readable-point grade version
         * (readable-design.md §2): graded pages with a measured share of all graded pages, Readable
         * groups with a measured page of all groups, the graded pages inside those groups, and which
         * floor withheld Readable as a range (`coverage`: those pages are under half the graded pages;
         * `renders`: fewer than 5 pages were measured and some group has none; `large_group`: a group
         * of 20 % or more of the graded pages was measured on fewer than 2 pages), none when it is a
         * point. Absent on a check graded at any other version.
         */
        readable: z
          .strictObject({
            measured_pages: CountSchema,
            graded_pages: CountSchema,
            groups_measured: CountSchema,
            groups_total: CountSchema,
            covered_pages: CountSchema,
            below_floor: z.strictObject({
              coverage: z.boolean(),
              renders: z.boolean(),
              large_group: z.boolean(),
            }),
            /**
             * The groups the large-group floor names (CTO note 059): each holds 20 % or more of the
             * graded pages and was measured on fewer than 2 of them (or fewer than all, if it has
             * fewer than 2); its key, its graded pages, its measured pages. Empty when the floor holds
             * for none.
             */
            large_groups: z.array(
              z.strictObject({ key: TemplateKeySchema, pages: CountSchema, measured: CountSchema }),
            ),
          })
          .optional(),
        /**
         * Row 17 (CTO note 103): what the check's full render did with the pages its plan held beyond
         * the sample: how many it planned (`planned`), how many of them it rendered, and the rest by
         * why not, most first (`not_rendered`; a reason is the engine's render/run.ts
         * `NotRenderedReason`). `planned` 0 is a site the sample had already rendered. It changes no
         * score. Absent on a check that ran no full render, and on one stored before it was recorded.
         */
        full_render: z
          .strictObject({
            planned: CountSchema,
            rendered: CountSchema,
            not_rendered: z.array(
              z.strictObject({
                reason: z.string().regex(/^[a-z][a-z_]*$/),
                pages: CountSchema.min(1),
              }),
            ),
            /**
             * CTO note 116: the full render's function failed. Its failure handler recorded this
             * (every planned page `phase_threw`, none rendered), gave the month's use back, and the
             * check was built from its sample. Absent on a full render that merged.
             */
            failed: z.literal(true).optional(),
          })
          .optional(),
      })
      .check(
        rules((w, rule) => {
          const cap = w.reached_render_cap;
          if (cap && cap.pages > cap.of) rule.fail('render_cap_pages');
          const full = w.full_render;
          if (full) {
            const unread = full.not_rendered.reduce((n, r) => n + r.pages, 0);
            const reasons = new Set(full.not_rendered.map((r) => r.reason));
            if (
              full.rendered + unread !== full.planned ||
              reasons.size !== full.not_rendered.length ||
              (full.failed === true && full.rendered !== 0)
            ) {
              rule.fail('full_render_counts');
            }
          }
        }),
      )
      .nullable(),
    content: ContentSummarySchema.nullable(),
    signals: z.array(SignalResultSchema),
    crawlers: z.array(CrawlerResultSchema),
    stack: StackSchema.nullable(),
    competitors: z.array(CompetitorSnapshotSchema),
    progress: ProgressSchema.nullable(),
  })
  .check(
    rules((c, rule) => {
      const ended = c.status === 'finished' || c.status === 'partial' || c.status === 'failed';
      const graded = c.status === 'finished' || c.status === 'partial';
      // A running check has progress. A deferred check may keep what it had (R1), and then it has
      // started. No other status has progress.
      const keptWhileDeferred =
        c.status === 'deferred' && c.started_at !== null && c.progress !== null;
      rule.exactlyWhen(
        'check_progress',
        c.status === 'running' || keptWhileDeferred,
        c.progress !== null,
      );
      if (c.status === 'queued' && c.started_at !== null) rule.fail('check_not_started');
      if ((c.status === 'running' || ended) && c.started_at === null) rule.fail('check_started');
      rule.exactlyWhen('check_finished_at', ended, c.finished_at !== null);
      rule.exactlyWhen('check_deferred_until', c.status === 'deferred', c.deferred_until !== null);
      rule.exactlyWhen('check_failure_reason', c.status === 'failed', c.failure_reason !== null);
      rule.exactlyWhen('check_coverage', graded, c.coverage !== null);
      const jobs = c.coverage?.jobs;
      // A crawl stopped at its page cap makes a check partial whose jobs may both have finished (S-511).
      const cappedPartial = c.status === 'partial' && stoppedAtPageCap(c.coverage);
      if (jobs && graded && !cappedPartial) {
        rule.exactlyWhen(
          'check_coverage_jobs',
          c.status === 'finished',
          jobs.crawl && jobs.crawler_tests,
        );
      }
      if (c.status === 'finished' && (c.technical_seo === null || c.ai_readability === null)) {
        rule.fail('check_both_grades');
      }
      if (!graded && (c.technical_seo || c.ai_readability)) rule.fail('check_grades_when_ended');
      const sent = c.result_email?.sent_at;
      if (sent && instant(c.result_email!.link_expires_at) <= instant(sent)) {
        rule.fail('check_result_link');
      }
      // I4, by the contract's count over the crawler rows (scoredCrawlersMeasured): an unwithheld grade
      // has two measured scored crawlers. The engine decides I4 with its own count (pages per crawler,
      // a crawler blocked by choice left out), which can differ; the grade names its reasons
      // (`withheld_reasons`).
      if (c.ai_readability && !c.ai_readability.withheld) {
        if (scoredCrawlersMeasured(c.crawlers ?? []) < 2) rule.fail('i4_withheld');
      }
    }),
  );

export type Coverage = z.infer<typeof CoverageSchema>;
export type CrawlerResult = z.infer<typeof CrawlerResultSchema>;
export type Check = z.infer<typeof CheckSchema>;
export type CompetitorSnapshot = z.infer<typeof CompetitorSnapshotSchema>;
