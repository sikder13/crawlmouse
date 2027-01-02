/**
 * The Home screen's example audit, its crawler table, its words-without-JavaScript card and its
 * alert card, as data from the bad-site fixture. The marketing copy around them is the component's.
 */
import { technicalSeoShown, type AccessCause, type CrawlerResult } from '@crawlmouse/types/v2';
import { ALL_SHOWN, type Features } from '../features';
import { crawlerOf, findCheck, fixesAsOf, siteOf, templateOf } from '../fixtures';
import { duration, percent, templateNoun, weekdayTime } from '../format';
import { mapLabel } from '../map-label';
import { toneOf, wholeScore } from '../letters';
import type { CrawlState } from '../progress';
import type { MapDrawing } from './map';
import { AI_READABILITY_LABEL, type GradeView } from './result';
import { isFreeFix } from './free-fixes';
import { exampleAiGrade } from './example-ai';
import { aiLetterBasis, aiShortSummary, seoShortSummary } from '../sentences';
import { capitalise } from '../words';
import type { ViewDataset } from '../fixtures';

/** The four crawlers the locked Home table shows, in its order. Which crawlers is a layout choice. */
export const HOME_CRAWLERS = ['Googlebot', 'GPTBot', 'ClaudeBot', 'PerplexityBot'] as const;

export interface VerdictView {
  verdict: CrawlerResult['verdict'];
  evidence: CrawlerResult['evidence_class'];
}

export interface HomeView {
  /** Which Goal 1 features may be named: the record the server entry point passed in. */
  features: Features;
  example: {
    domain: string;
    duration: string;
    pagesCrawled: number;
    pagesTotal: number;
    links: number;
    /** Technical SEO, then AI readability unless the Goal 1 switch hides its letter. */
    grades: GradeView[];
    map: MapDrawing;
    mapLabel: string;
  };
  crawlers: {
    productHeader: string;
    rows: {
      crawler: string;
      homepage: VerdictView;
      products: VerdictView;
      /** The share of text it can read; null while the Goal 1 switch hides `nojs`. */
      text: string | null;
      obstacle: string;
    }[];
  };
  withoutJs: {
    path: string;
    browserWords: number;
    bot: string;
    botWords: number;
    share: number;
    templatePages: number;
    templateNoun: string;
  };
  alert: {
    title: string;
    time: string;
    domain: string;
    changedFile: string;
    changedAt: string | null;
    pagesAffected: number;
    diff: { removed: string[]; added: string[] };
  };
}

/**
 * A crawler whose check records a without-JavaScript finding on any template, including one the
 * table does not show: a thin verdict, or a client-rendered template as its cause.
 */
function isNojsFinding(c: CrawlerResult): boolean {
  return (
    c.cause === 'client_rendered_template' ||
    c.by_template.some((x) => x.verdict === 'allowed_thin')
  );
}

/** What is in the crawler's way, as the check recorded it. */
function obstacle(c: CrawlerResult, productNoun: string): string {
  if (c.group === 'search_engine' && c.verdict === 'allowed') {
    return 'nothing: robots.txt allows it and it renders JavaScript';
  }
  const phrases: Record<AccessCause, string> = {
    cloudflare_1020: 'a Cloudflare firewall rule',
    bot_fight_mode: 'Bot Fight Mode',
    client_rendered_template: `the ${productNoun} template is client-rendered`,
    robots_txt_disallow: 'a robots.txt rule',
    automation_challenge: 'an automation challenge at the edge',
    rate_limit_429: 'rate limiting',
    pay_per_crawl_402: 'pay per crawl',
    cross_host_redirect: 'a redirect to another host',
    verified_bot_only: 'an edge that admits only verified crawlers',
  };
  return c.cause ? phrases[c.cause] : 'nothing';
}

/**
 * `end` is the crawl screen's replay at its end, so Home's example is that replay scrubbed to its
 * last frame; its counts are the stream's own (synthesise.test.ts shows they equal the check's).
 * `features`: what the Goal 1 switch hides, read by the server entry point; nothing by default.
 */
export function homeView(
  d: ViewDataset,
  checkId: string,
  { map, end }: { map: MapDrawing; end: CrawlState },
  features: Features = ALL_SHOWN,
): HomeView {
  if (end.ended === null || !end.grades || end.pages_estimated === null) {
    throw new Error('Home shows the replay at its end');
  }
  const check = findCheck(d, checkId);
  const site = siteOf(d, check);
  const coverage = check.coverage!;
  const t = technicalSeoShown(end.grades.technical_seo)!;
  if (end.grades.ai_readability.withheld || t.grade === null || t.score === null) {
    throw new Error('The Home example is a graded audit');
  }
  // The AI letter at grade version 2.3.0, the engine's own over the stored parts: the figure the
  // Product page shows for this check (note 083), not the 2.0.0 grade the record stores.
  const ai = exampleAiGrade(check.ai_readability!);
  const fixes = fixesAsOf(d, check);
  const isOpen = (f: (typeof fixes)[number]) => isFreeFix(d, check, f);

  // The template most pages share: the one the table's second verdict column is about.
  const product = [...coverage.templates]
    .filter((x) => x.template_key !== '/')
    .sort((a, b) => b.pages - a.pages)[0]!;
  const productNoun = templateNoun(product.label);
  const cell = (c: CrawlerResult, key: string): VerdictView => {
    const byT = c.by_template.find((x) => x.template_key === key);
    if (!byT) throw new Error(`${c.ua} has no verdict for ${key}`);
    return { verdict: byT.verdict, evidence: c.evidence_class };
  };

  // The example of words lost without JavaScript: the sampled page that loses the most.
  const page = d.page_results
    .filter((p) => p.check_id === check.id && p.sampled && p.without_js?.state === 'empty_shell')
    .sort(
      (a, b) =>
        b.without_js!.rendered_words -
        b.without_js!.raw_words -
        (a.without_js!.rendered_words - a.without_js!.raw_words),
    )[0];
  if (!page?.without_js) throw new Error('No sampled page is an empty shell');
  const pageKey = templateOf(
    coverage.templates.map((x) => x.template_key),
    page.url,
  );
  const pageTemplate = coverage.templates.find((x) => x.template_key === pageKey)!;
  // What a crawler that does not run scripts receives: one the site lets in, on that template,
  // preferring one of the crawlers the table above has already named.
  const readsThin = (c: CrawlerResult) =>
    c.group !== 'search_engine' &&
    c.by_template.some(
      (x) => x.template_key === pageTemplate.template_key && x.verdict === 'allowed_thin',
    );
  const bot =
    HOME_CRAWLERS.map((ua) => check.crawlers.find((c) => c.ua === ua)).find(
      (c): c is CrawlerResult => c !== undefined && readsThin(c),
    ) ?? check.crawlers.find(readsThin);
  if (!bot) throw new Error('No crawler reads that template thin');

  const change = d.changes.find(
    (c) => c.site_id === site.id && c.subject === 'crawler_access' && c.kind === 'opened' && c.ua,
  );
  if (!change) throw new Error('The example site has no crawler-access change');
  const zone = d.accounts.find((a) => a.id === site.account_id)?.timezone ?? 'UTC';

  // `nojs` hidden: a page reachable only through JavaScript is drawn and counted as an ordinary
  // page, and its link as an ordinary link, so neither the triangle (whose legend item is gone), the
  // dashed edge nor the label names JavaScript.
  const drawn: MapDrawing = features.nojs
    ? map
    : {
        ...map,
        nodes: map.nodes.map((n) => ({
          ...n,
          kind: n.kind === 'js_only' ? ('page' as const) : n.kind,
          via: n.via === 'javascript' ? ('link' as const) : n.via,
        })),
      };

  return {
    features,
    example: {
      domain: site.host,
      duration: duration(end.elapsed_ms),
      pagesCrawled: end.pages_crawled,
      pagesTotal: end.pages_estimated,
      links: end.links_found,
      grades: [
        {
          label: 'Technical SEO',
          letter: t.grade,
          score: wholeScore(t.score),
          tone: toneOf(t.grade),
          withheld: false,
          summary: seoShortSummary(check, fixes, isOpen),
          basis: null,
        },
        ...(features.ai_letter
          ? [
              {
                label: AI_READABILITY_LABEL,
                letter: ai.grade!,
                score: wholeScore(ai.total!),
                tone: toneOf(ai.grade!),
                withheld: false,
                summary: aiShortSummary(check, features.nojs),
                basis: aiLetterBasis(ai),
              },
            ]
          : []),
      ],
      map: drawn,
      mapLabel: mapLabel(drawn.nodes, false),
    },
    crawlers: {
      productHeader: `${capitalise(productNoun.pages)} · ${product.pages}`,
      // `nojs` hidden: a crawler whose row is a without-JavaScript finding (a thin verdict, or a
      // client-rendered template in its way) is left out of the table. No row is reworded, so each
      // row shown says what the check recorded.
      rows: HOME_CRAWLERS.map((ua) => crawlerOf(check, ua))
        .filter((c) => features.nojs || !isNojsFinding(c))
        .map((c) => {
          const ua = c.ua;
          return {
            crawler: ua,
            homepage: cell(c, '/'),
            products: cell(c, product.template_key),
            text: !features.nojs
              ? null
              : c.text_share === null
                ? 'not measured'
                : `${percent(c.text_share)}%`,
            obstacle: obstacle(c, productNoun.adjective),
          };
        }),
    },
    withoutJs: {
      path: new URL(page.url).pathname,
      browserWords: page.without_js.rendered_words,
      bot: bot.ua,
      botWords: page.without_js.raw_words,
      share: percent(page.without_js.raw_words / page.without_js.rendered_words),
      templatePages: pageTemplate.pages,
      templateNoun: templateNoun(pageTemplate.label).adjective,
    },
    alert: {
      title: change.summary.replace(new RegExp(` on ${site.host.replace(/\./g, '\\.')}$`), ''),
      time: weekdayTime(change.detected_at, zone),
      domain: site.host,
      changedFile: change.where,
      changedAt: change.cause?.changed_at ? weekdayTime(change.cause.changed_at, zone) : null,
      pagesAffected: change.pages_affected,
      diff: { removed: change.cause?.diff?.removed ?? [], added: change.cause?.diff?.added ?? [] },
    },
  };
}
