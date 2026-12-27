/**
 * Row 17's full render (CTO notes 064, 065): a check a Pro or Agency member asks for, whose render set
 * is every graded page, through PR A's group pick (group-sample.ts `selectGroupRenders`), up to
 * FULL_RENDER_MAX_PAGES pages a run. A Pro account has 10 a month and an Agency account 30
 * (`GATES[tier].fullRendersPerMonth`). It exists only at the Readable-point grade version, where the
 * candidates are the graded pages and the build admits a render of any of them (build/plan.ts
 * `renderCandidates`).
 *
 * The check's own render step renders the sample as every check does. The pipeline then renders the
 * rest of the plan in chunks of FULL_RENDER_CHUNK_PAGES, one step each, under one hard budget of
 * browser time; this module plans them and merges the chunks with the sample.
 *
 * WHAT IT RENDERS. selectGroupRenders over the graded candidates at FULL_RENDER_MAX_PAGES, less what
 * the sample holds. The pick's order does not depend on its cap, so at the Readable-point versions
 * before the fair rules the sample's graded picks are its first picks and the plan is the rest of the
 * same pick. At the fair-rules version the sample is picked in another order and can hold replacements
 * (group-sample.ts), so the plan is the pick less those pages, wherever they stand in it. The pages
 * rendered in all, the sample's included, are at most FULL_RENDER_MAX_PAGES.
 *
 * WHAT IT COSTS, AT MOST. FULL_RENDER_MAX_BROWSER_MS of browser time, whatever a request costs: each
 * chunk's allowance is what the budget has left, and rendering stops for the rest when it cannot take
 * a page's two renders (`check_cap`). A page not reached is in the outcome as not rendered, with why,
 * so the count of pages measured is read from the data.
 */
import { siteEstimate } from './estimate.js';
import { selectGroupRenders, type GroupSampledPage } from './group-sample.js';
import {
  RESERVE_PER_RENDER_MS,
  type NotRenderedReason,
  type RenderedPage,
  type RenderOutcome,
} from './run.js';
import { oncePerUrl, type RenderCandidate } from './sample.js';

/** The most pages a full render renders, the sample's included: "up to 500 pages a run" (note 064). */
export const FULL_RENDER_MAX_PAGES = 500;

/**
 * The most browser time one full render may spend: 3,200 s, FULL_RENDER_MAX_PAGES at 6.4 browser-
 * seconds a page, both sides (measured on staging: css-tricks, 152 s for 24 pages, about 6.3 s; row 17
 * plan). At Browser Run's $0.09 a browser-hour that is 3,200 × 0.09 ÷ 3,600 = $0.08, so Pro's 10 a
 * month are $0.80, about 4% of its $19. A site slower than that measures fewer pages, the rest
 * `check_cap`; it never costs more.
 */
export const FULL_RENDER_MAX_BROWSER_MS = FULL_RENDER_MAX_PAGES * 6_400;

/**
 * What a page reserves before it renders: its two renders' request timeouts (run.ts). A full render
 * whose budget has less than this left can start no page, so it stops.
 */
export const FULL_RENDER_PAGE_RESERVE_MS = 2 * RESERVE_PER_RENDER_MS;

/** The pages one step of a full render renders: two renders each, inside the route's 300 s. */
export const FULL_RENDER_CHUNK_PAGES = 25;

/**
 * The pages a full render renders after the sample, in the order it renders them: PR A's group pick
 * over `candidates` at FULL_RENDER_MAX_PAGES, less the pages `sampled` holds (rendered or not: the
 * sample's own reason stands for them), cut so the two together hold at most FULL_RENDER_MAX_PAGES.
 */
export function fullRenderPlan(
  candidates: readonly RenderCandidate[],
  groups: ReadonlyMap<string, string>,
  openFixTemplates: readonly string[],
  sampled: Pick<RenderOutcome, 'pages'>,
): GroupSampledPage[] {
  const held = new Set(sampled.pages.map((p) => p.url));
  const room = Math.max(0, FULL_RENDER_MAX_PAGES - held.size);
  return selectGroupRenders(candidates, groups, openFixTemplates, FULL_RENDER_MAX_PAGES)
    .filter((p) => !held.has(p.url))
    .slice(0, room);
}

/**
 * The check's render outcome after a full render: the sample's pages, then the chunks' pages, each
 * under the reason the plan picked it for, then every planned page no chunk reached, not rendered with
 * `notReached` (the budget spent: `check_cap`; the full render's time spent: `out_of_time`). A URL is
 * taken once, the first time it is seen. The browser time is the sum. The site estimate is taken again
 * over every graded candidate's Readable group, from every page of the graded phase rendered. `full`
 * marks it.
 */
export function mergeFullRender(
  sampled: RenderOutcome,
  chunks: Pick<RenderOutcome, 'pages' | 'browser_ms' | 'settle_failed'>,
  plan: readonly GroupSampledPage[],
  candidates: readonly RenderCandidate[],
  groups: ReadonlyMap<string, string>,
  notReached: Extract<NotRenderedReason, 'check_cap' | 'out_of_time'>,
): RenderOutcome {
  const reasonOf = new Map(plan.map((p) => [p.url, p.picked_for]));
  const pages: RenderedPage[] = [];
  const seen = new Set<string>();
  const add = (p: RenderedPage) => {
    if (seen.has(p.url)) return;
    seen.add(p.url);
    pages.push(p);
  };
  for (const p of sampled.pages) add(p);
  for (const p of chunks.pages) add({ ...p, picked_for: reasonOf.get(p.url) ?? p.picked_for });
  for (const p of plan) add({ ...p, rendered: false, reason: notReached });
  const shares = new Map(
    pages.flatMap((p) =>
      p.rendered && p.picked_for !== 'empty_root'
        ? [[p.url, p.without_js.text_share] as const]
        : [],
    ),
  );
  const graded = (c: RenderCandidate) => c.kind === 'content' && c.status_code === 200 && c.is_html;
  const estimate = siteEstimate(
    oncePerUrl(candidates.filter(graded)).map((c) => ({
      template_key: groups.get(c.url) ?? c.template_key,
      text_share: shares.get(c.url) ?? null,
    })),
    'group',
  );
  return {
    pages,
    browser_ms: sampled.browser_ms + chunks.browser_ms,
    estimate,
    settle_failed: sampled.settle_failed || chunks.settle_failed,
    full: true,
  };
}

/**
 * What a full render did with its plan (CTO note 103): how many pages the plan held beyond the sample
 * (`planned`), how many of them rendered, and the rest by why not, most first, then by reason. A
 * planned page no chunk reached counts under `notReached`, as `mergeFullRender` marks it. Only the
 * plan's pages are counted. It is stored on the check (`without_js.full_render`) so a read-only query
 * can count the reasons and the site page can say what happened, from the record.
 */
export interface FullRenderSummary {
  planned: number;
  rendered: number;
  not_rendered: { reason: NotRenderedReason; pages: number }[];
  /**
   * The full render's function failed (CTO note 116): its failure handler wrote this summary, gave
   * the month's use back, and the check was built from its sample. Absent on one that merged.
   */
  failed?: true;
}

export function fullRenderSummary(
  plan: readonly Pick<GroupSampledPage, 'url'>[],
  done: Pick<RenderOutcome, 'pages'>,
  notReached: Extract<NotRenderedReason, 'check_cap' | 'out_of_time'>,
): FullRenderSummary {
  const outcomeOf = new Map<string, RenderedPage>();
  for (const p of done.pages) if (!outcomeOf.has(p.url)) outcomeOf.set(p.url, p);
  const planned = [...new Set(plan.map((p) => p.url))];
  let rendered = 0;
  const why = new Map<NotRenderedReason, number>();
  for (const url of planned) {
    const p = outcomeOf.get(url);
    if (p?.rendered) {
      rendered += 1;
      continue;
    }
    const reason = p === undefined ? notReached : p.reason;
    why.set(reason, (why.get(reason) ?? 0) + 1);
  }
  const not_rendered = [...why]
    .map(([reason, pages]) => ({ reason, pages }))
    .sort((a, b) => b.pages - a.pages || (a.reason < b.reason ? -1 : 1));
  return { planned: planned.length, rendered, not_rendered };
}

/**
 * The summary a full render's failure handler records (CTO note 116): the function threw, so none of
 * its pages reached the check. `plan` is the stored plan, or null when the function failed before it
 * stored one; every planned page counts as `phase_threw`, and a full render that failed before its
 * plan records 0 planned. Marked `failed`, so it never reads as a site with nothing left to render.
 */
export function failedFullRenderSummary(
  plan: readonly Pick<GroupSampledPage, 'url'>[] | null,
): FullRenderSummary {
  const planned = new Set((plan ?? []).map((p) => p.url)).size;
  return {
    planned,
    rendered: 0,
    not_rendered: planned > 0 ? [{ reason: 'phase_threw', pages: planned }] : [],
    failed: true,
  };
}
