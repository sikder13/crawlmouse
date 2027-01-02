/**
 * The approved Home's example audit, read from the example data set: every figure, crawler, fix
 * and rule the page shows is built here from the check's rows, so the page cannot name something
 * the data does not hold (OPERATING-RULES §10). What the Goal 1 switch hides or marks coming is
 * read from `features`, the record the server entry point passes in.
 */
import { wholeScore } from '../letters';
import { technicalSeoShown, type CrawlerResult } from '@crawlmouse/types/v2';
import { ALERT_LABELS } from '../copy/site';
import { isSoon, ruleSoon, type Features } from '../features';
import { findCheck, fixesAsOf, siteOf, type ViewDataset } from '../fixtures';
import {
  clock,
  dateTimeUtc,
  listOf,
  nextWeekly,
  percent,
  templateNoun,
  weekdayTimeZoned,
} from '../format';
import { count } from '../words';
import { HOME_COPY } from '../copy/home';
import { exampleAiGrade } from './example-ai';
import { keptOutClauses, NOT_YET_IN_THE_SCORE, partsNotInScore } from '../sentences';
import type { MapShape } from './home-graph';

/** The design's pill classes, by the product's pill state. */
export type Tone = 'ok' | 'thin' | 'ch' | 'bad' | 'wait';

export interface Cell {
  tone: Tone;
  label: string;
}

/**
 * A verdict's pill: its words and its tone. Given by the caller, because the verdicts' words live in
 * components/v2/verdicts.ts, which lib does not import (preview-guard.test.ts); the screen's
 * `verdictCell` is the one the pages pass.
 */
export type CellOf = (verdict: CrawlerResult['verdict']) => Cell;

export interface CrawlerRow {
  ua: string;
  cells: Cell[];
  /** "31%"; null while `nojs` is hidden. */
  text: string | null;
  cause: string;
  /** The crawler's verdict over all templates, for the demo's resolving rows. */
  overall: Cell;
}

export interface CrawlerGroup {
  key: CrawlerResult['group'];
  title: string;
  note: string | null;
  rows: CrawlerRow[];
}

export interface HomeStory {
  features: Features;
  domain: string;
  pages: number;
  links: number;
  /** The crawl's length, in seconds, and as the crawl screen's clock reads it ("2:11"). */
  seconds: number;
  clock: string;
  testedAt: string;
  pagesSampled: number;
  templates: { label: string; pages: number }[];
  seo: { letter: string; score: number };
  ai: {
    /** The parts the letter is from (the engine's `total_from`), as Product shows them. */
    parts: { label: string; score: number; max: number }[];
    /** A line for each part not in the score: "Quotable · not yet in the score". */
    notInScore: string[];
    letter: string;
    total: number;
    /** `ai_letter` marked coming: the parts show, the letter does not. */
    soon: boolean;
    /** `ai_letter` hidden: no AI readability at all. */
    hidden: boolean;
  };
  orphans: number;
  /** The link map's shape, from the templates' page counts and the structure row. */
  mapShape: MapShape;
  /** The hero lane and the crawler scene's sentences, from the crawler rows. */
  lane: { blocked: string; crawlersFact: string; crawlersSupp: string | null };
  /** What the crawl scene says it is doing, in order; the last is its final frame. */
  crawlSteps: string[];
  /** Pages of the client-rendered template; null while `nojs` is hidden. */
  emptyPages: { count: number; noun: string } | null;
  nojsSoon: boolean;
  /** AI search crawlers that get nothing, of all AI search crawlers. */
  aiSearchNothing: { count: number; of: number; who: string };
  groups: CrawlerGroup[];
  /** The demo's resolving rows: the AI crawlers. */
  aiRows: (CrawlerRow & { groupLabel: string })[];
  fix: {
    rank: number;
    of: number;
    title: string;
    minutes: number | null;
    aiEffect: number;
    seoEffect: number;
    pages: number;
    packet: { heading: string; lines: string[] }[];
    verify: { command: string; expect: string };
  };
  words: {
    path: string;
    title: string;
    browser: number;
    bot: string;
    botWords: number;
    share: number;
    /** The first line of what the crawler receives: the page's title element. */
    rawHead: string;
    /** The root element the empty shell holds, by the framework the check detected. */
    shellRoot: string | null;
  };
  proof: { read: number; of: number; notReading: string };
  alert: {
    from: string;
    title: string;
    cause: string;
    diff: { removed: string[]; added: string[] };
  };
  watch: {
    next: string;
    cadence: string;
    rules: { label: string; soon: boolean }[];
  };
}

/** The labels the design gives each crawler group. */
const GROUPS: Record<CrawlerResult['group'], { title: string; note: string; short: string }> = {
  search_engine: {
    title: 'Search engines',
    note: 'by robots.txt, not fetched',
    short: 'search',
  },
  ai_search: {
    title: 'AI search and answers',
    note: 'counts towards AI readability',
    short: 'AI search',
  },
  ai_training: {
    title: 'AI training',
    note: 'not scored; blocking these is your choice',
    short: 'AI training',
  },
};

const CAUSES: Record<string, string> = {
  cloudflare_1020: 'Cloudflare firewall rule (error 1020)',
  bot_fight_mode: 'Bot Fight Mode challenge',
  client_rendered_template: 'client-rendered template',
  robots_txt_disallow: 'a robots.txt rule',
  automation_challenge: 'an automation challenge at the edge',
  rate_limit_429: 'rate limiting',
  pay_per_crawl_402: 'pay per crawl',
  cross_host_redirect: 'a redirect to another host',
  verified_bot_only: 'an edge that admits only verified crawlers',
};

/** A thin verdict, or a client-rendered cause: what the `nojs` switch hides. */
const nojsFinding = (c: CrawlerResult) =>
  c.cause === 'client_rendered_template' || c.by_template.some((x) => x.verdict === 'allowed_thin');

const READS = new Set(['allowed', 'allowed_thin']);

const PART_LABEL = {
  access: 'Access',
  readable: 'Readable',
  quotable: 'Quotable',
  signals: 'Signals',
} as const;

/** `now`: when the page is built; the next weekly check is read from the site's schedule after it. */

export function homeStory(
  d: ViewDataset,
  checkId: string,
  now: string,
  features: Features,
  cellOf: CellOf,
): HomeStory {
  const check = findCheck(d, checkId);
  const site = siteOf(d, check);
  const coverage = check.coverage!;
  const t = technicalSeoShown(check.technical_seo)!;
  const ai = check.ai_readability!;
  const aiGrade = exampleAiGrade(ai);
  const structure = check.structure!;
  if (check.finished_at === null || check.started_at === null || check.tested_at === null) {
    throw new Error('The Home example is a finished check');
  }
  if (t.grade === null || t.score === null || ai.withheld || ai.grade === null) {
    throw new Error('The Home example is a graded audit');
  }
  const zone = d.accounts.find((a) => a.id === site.account_id)?.timezone ?? 'UTC';
  const templates = coverage.templates;
  const nojs = features.nojs;

  const row = (c: CrawlerResult): CrawlerRow => ({
    ua: c.ua,
    cells: templates.map((tpl) => {
      const byT = c.by_template.find((x) => x.template_key === tpl.template_key);
      if (!byT) throw new Error(`${c.ua} has no verdict for ${tpl.template_key}`);
      return cellOf(byT.verdict);
    }),
    text: !nojs ? null : c.text_share === null ? 'not measured' : `${percent(c.text_share)}%`,
    cause:
      c.cause === null
        ? c.group === 'search_engine'
          ? 'robots.txt allows it'
          : 'nothing'
        : (CAUSES[c.cause] ?? c.cause),
    overall: cellOf(c.verdict),
  });

  const shown = check.crawlers.filter((c) => nojs || !nojsFinding(c));
  const groups = (['search_engine', 'ai_search', 'ai_training'] as const)
    .map((key) => ({
      key,
      title: GROUPS[key].title,
      // Which group counts towards the AI letter is said only while the letter can be shown.
      note: key === 'ai_search' && !features.ai_letter ? null : GROUPS[key].note,
      rows: shown.filter((c) => c.group === key).map(row),
    }))
    .filter((g) => g.rows.length > 0);

  const aiSearch = check.crawlers.filter((c) => c.group === 'ai_search');
  const nothing = aiSearch.filter((c) => !READS.has(c.verdict));
  const blockedTraining = check.crawlers.filter(
    (c) => c.group === 'ai_training' && !READS.has(c.verdict),
  );

  // The largest template that is not the homepage: the one whose pages the client renders.
  const thin = templates.find((tpl) =>
    check.crawlers.some((c) =>
      c.by_template.some(
        (x) => x.template_key === tpl.template_key && x.verdict === 'allowed_thin',
      ),
    ),
  );

  const fixes = fixesAsOf(d, check).filter((f) => f.rank !== null);
  const top = [...fixes].sort((a, b) => a.rank! - b.rank!)[0];
  if (!top?.packet) throw new Error('The example has no ranked fix with a packet');
  const rank = [...fixes].sort((a, b) => a.rank! - b.rank!).indexOf(top) + 1;

  const page = d.page_results
    .filter((p) => p.check_id === check.id && p.sampled && p.without_js?.state === 'empty_shell')
    .sort(
      (a, b) =>
        b.without_js!.rendered_words -
        b.without_js!.raw_words -
        (a.without_js!.rendered_words - a.without_js!.raw_words),
    )[0];
  if (!page?.without_js) throw new Error('No sampled page is an empty shell');
  const pageTemplate = page.template_key;
  const bot =
    check.crawlers.find(
      (c) =>
        c.group === 'ai_search' &&
        c.by_template.some((x) => x.template_key === pageTemplate && x.verdict === 'allowed_thin'),
    ) ?? check.crawlers.find((c) => c.by_template.some((x) => x.verdict === 'allowed_thin'));
  if (!bot) throw new Error('No crawler reads that template thin');

  const ai6 = check.crawlers.filter((c) => c.group !== 'search_engine');
  const notReading = ai6.filter((c) => !READS.has(c.verdict));

  const change = d.changes.find(
    (c) => c.site_id === site.id && c.subject === 'crawler_access' && c.kind === 'opened' && c.ua,
  );
  if (!change?.cause?.diff) throw new Error('The example site has no crawler-access change');
  const rules = d.alert_rules
    .filter((r) => r.account_id === site.account_id && r.site_id === null && r.enabled)
    .filter((r) => r.kind !== 'new_orphans' && r.kind !== 'any_change')
    .map((r) => ({
      label: ALERT_LABELS[r.kind](r.threshold_points),
      soon: ruleSoon(r.kind, features),
    }))
    .filter((r, i, all) => all.findIndex((x) => x.label === r.label) === i);
  const schedule = site.schedule;
  if (
    schedule?.cadence !== 'weekly' ||
    schedule.iso_weekday === null ||
    schedule.hour_local === null
  )
    throw new Error('The example site is checked weekly');
  const next = nextWeekly(
    { iso_weekday: schedule.iso_weekday, hour_local: schedule.hour_local },
    now,
    zone,
  );

  // The AI parts the letter is from, named as the Result screen names them (CTO note 100): the
  // engine's grade says which (`total_from`), so the bars add up to the figure beside them. A part
  // left out is named with Product's words, not drawn. The example is graded, so a part without a
  // score is a broken data set, not a state the page draws.
  const left = partsNotInScore(aiGrade);
  const scored = (['access', 'readable', 'quotable', 'signals'] as const).filter(
    (k) => !left.includes(k),
  );
  const notInScore = left.map((k) => `${PART_LABEL[k]} · ${NOT_YET_IN_THE_SCORE}`);
  const parts = scored.map((k) => {
    const score = ai.components[k].score;
    if (score === null) throw new Error(`The example's AI part ${k} has no score`);
    return { label: PART_LABEL[k], score, max: ai.components[k].max };
  });

  // The map: the homepage, the next-largest template under it (listings), the largest template's
  // pages under those (leaves, less the orphans), every other page linked from home (direct).
  const bySize = templates.filter((tpl) => tpl.pages > 1).sort((a, b) => b.pages - a.pages);
  const leavesTpl = bySize[0];
  const listingsTpl = bySize[1];
  const listings = listingsTpl?.pages ?? 0;
  const leaves = Math.max(0, (leavesTpl?.pages ?? 0) - structure.orphan_pages);
  const mapShape: MapShape = {
    listings,
    leaves,
    direct: Math.max(0, coverage.pages_crawled - 1 - listings - leaves - structure.orphan_pages),
    orphans: structure.orphan_pages,
    // A JavaScript-only page is a without-JavaScript finding: none while `nojs` is hidden.
    jsOnly: nojs ? structure.js_only_pages : 0,
  };
  const blocked = check.crawlers.find((c) => c.verdict.startsWith('blocked'));
  const thinSearch = aiSearch.filter((c) => c.verdict === 'allowed_thin');
  const lane = {
    blocked: blocked
      ? `${blocked.ua}: ${cellOf(blocked.verdict).label}`
      : HOME_COPY.lane.noneBlocked,
    // The product's own clauses (lib/v2/sentences.ts): "PerplexityBot gets a challenge page".
    crawlersFact:
      nothing.length === 0
        ? HOME_COPY.lane.nothingCount(0, aiSearch.length)
        : `${keptOutClauses(nothing).join('; ')}.`,
    crawlersSupp:
      nojs && thin && thinSearch.length > 0
        ? HOME_COPY.lane.thin(
            thinSearch.length,
            nothing.length > 0,
            templateNoun(thin.label).adjective,
          )
        : null,
  };

  return {
    features,
    mapShape,
    lane,
    crawlSteps: HOME_COPY.crawlSteps(coverage.pages_discovered),
    domain: site.host,
    pages: coverage.pages_crawled,
    links: structure.internal_links,
    seconds: Math.round((Date.parse(check.finished_at) - Date.parse(check.started_at)) / 1000),
    clock: clock(Date.parse(check.finished_at) - Date.parse(check.started_at)),
    testedAt: dateTimeUtc(check.tested_at),
    pagesSampled: coverage.pages_sampled,
    templates: templates.map((tpl) => ({ label: tpl.label, pages: tpl.pages })),
    seo: { letter: t.grade, score: wholeScore(t.score) },
    ai: {
      parts,
      notInScore,
      // The engine's letter at grade version 2.3.0 over the stored parts, the figure Product shows
      // for this check (note 083), not the 2.0.0 grade the record stores (D 41).
      letter: aiGrade.grade!,
      total: wholeScore(aiGrade.total!),
      soon: isSoon(features, 'ai_letter'),
      hidden: !features.ai_letter,
    },
    orphans: structure.orphan_pages,
    emptyPages:
      nojs && thin ? { count: thin.pages, noun: templateNoun(thin.label).adjective } : null,
    nojsSoon: isSoon(features, 'nojs'),
    aiSearchNothing: {
      count: nothing.length,
      of: aiSearch.length,
      who: listOf([
        ...nothing.map((c) => `${c.ua} ${cellOf(c.verdict).label}`),
        ...blockedTraining.map((c) => `${c.ua} (training) ${cellOf(c.verdict).label}`),
      ]),
    },
    groups,
    aiRows: shown
      .filter((c) => c.group !== 'search_engine')
      .map((c) => ({ ...row(c), groupLabel: GROUPS[c.group].short })),
    fix: {
      rank,
      of: fixes.length,
      title: top.title,
      minutes: top.effort?.kind === 'minutes' ? top.effort.minutes : null,
      aiEffect: top.effect.ai_readability ?? 0,
      seoEffect: top.effect.technical_seo ?? 0,
      pages: top.affected_pages,
      packet: [
        { heading: 'Context', lines: top.packet.context.slice(1) },
        { heading: 'Change', lines: top.packet.change },
        {
          heading: 'Verify',
          lines: top.packet.verify
            ? [top.packet.verify.command, `→ expect ${top.packet.verify.expect}`]
            : [],
        },
      ].filter((s) => s.lines.length > 0),
      verify: top.packet.verify
        ? { command: top.packet.verify.command, expect: top.packet.verify.expect }
        : { command: '', expect: '' },
    },
    words: {
      path: new URL(page.url).pathname,
      title: page.title?.text ?? '',
      rawHead: `<title>${page.title?.text ?? ''}</title>`,
      browser: page.without_js.rendered_words,
      bot: bot.ua,
      botWords: page.without_js.raw_words,
      share: percent(page.without_js.text_share),
      shellRoot: check.stack?.frontend?.framework === 'nextjs' ? '<div id="__next"></div>' : null,
    },
    proof: {
      read: ai6.length - notReading.length,
      of: ai6.length,
      notReading: notReading.map((c) => `${c.ua} ${cellOf(c.verdict).label}`).join(' · '),
    },
    alert: {
      from: weekdayTimeZoned(change.detected_at, zone),
      title: change.summary,
      cause: `${change.where} changed ${weekdayTimeZoned(change.cause.changed_at!, zone)} · ${count(change.pages_affected)} pages`,
      diff: change.cause.diff,
    },
    watch: {
      next: `${weekdayTimeZoned(next, zone)}`,
      cadence: 'weekly',
      rules,
    },
  };
}
