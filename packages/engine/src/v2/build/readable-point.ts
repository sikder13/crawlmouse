/**
 * Readable as a point (readable-design.md §2, CTO note 058), behind the Readable-point switch. A check
 * created with the switch on names READABLE_POINT_GRADE_VERSION; one created with it off names
 * GRADE_VERSION and is graded exactly as before (grade/readable.ts, which this module does not change).
 *
 * Over the graded pages, grouped by readable-groups.ts:
 *
 *   value(g)  = median text_share of g's measured pages, for a group with one
 *   share     = Σ_g pages(g) × value(g) / Σ_g pages(g), over the groups with a measured page
 *               (render/estimate.ts `site_text_share`, recomputed over the groups)
 *   Readable  = 30 × (Σ_measured-g pages(g) × value(g) + pages in groups with none × share) / graded pages
 *
 * which is 30 × share. It is withheld, as today's range over the groups, below either floor:
 *
 *   - `coverage`: the pages in groups with a measured page are under READABLE_FLOOR.min_covered_share
 *     of the graded pages;
 *   - `renders`: fewer than READABLE_FLOOR.min_measured_pages pages were measured and some group has
 *     none (a site whose every group has a measured page is a census, whatever its size);
 *   - `large_group` (CTO note 059): a group holding READABLE_FLOOR.large_group_share or more of the
 *     graded pages has fewer than READABLE_FLOOR.large_group_min_measured measured pages (or fewer than
 *     its own page count, for a smaller group). One page's share does not stand for a large section:
 *     inside groups the panel measured more than once, shares spread widely. Withheld this way, the
 *     range counts that group's pages at 0 and at 1.
 *
 * The result is given to the grade as ReadablePage inputs (`inputs`) that grade/readable.ts's
 * `readableScore` turns into exactly that number or range: each page carries its group's value (the
 * share, for a page in a group with none, unless a floor holds, when it carries none). A page keeps its
 * crawl template key, so a fix's effect that names a template still finds its pages; a template whose
 * pages fall in more than one group is keyed per group, so each key's pages carry one value.
 */
import type { ReadablePage } from '../grade/readable.js';
import { siteEstimate, type SiteEstimate } from '../render/estimate.js';
import { readableGroups } from '../render/readable-groups.js';
import { gradeVersionOf } from './grade-versions.js';

// The versions, one per setting of this switch and the two others, are in grade-versions.ts.
export { GRADE_VERSIONS, isReadablePoint, READABLE_POINT_GRADE_VERSION } from './grade-versions.js';

/** The version a new check is created at, with this switch on or off and the others off. */
export const gradeVersionFor = (readablePointOn: boolean): string =>
  gradeVersionOf({ readablePoint: readablePointOn, aiLetter: false, fairRules: false });

/**
 * The floors: §2.4's two, and CTO note 059's large group (a group holding `large_group_share` or more
 * of the graded pages needs `large_group_min_measured` measured pages, or all of its pages when it has
 * fewer). Proposals the panel tests; not tuned from it.
 */
export const READABLE_FLOOR = {
  min_covered_share: 0.5,
  min_measured_pages: 5,
  large_group_share: 0.2,
  large_group_min_measured: 2,
} as const;

/** Which floor withheld Readable; both false when it is a point. */
export interface ReadableFloors {
  /** The pages in groups with a measured page are under min_covered_share of the graded pages. */
  coverage: boolean;
  /** Fewer than min_measured_pages pages were measured, and some group has none. */
  renders: boolean;
  /** A group of large_group_share or more of the graded pages has too few measured pages. */
  large_group: boolean;
}

/** A group the large-group floor names: its key, its graded pages and its measured pages. */
export interface ShortGroup {
  key: string;
  pages: number;
  measured: number;
}

/** What Readable was measured on, as the check records it (`Check.without_js.readable`). */
export interface ReadableSample {
  /** Graded pages with a measured share. */
  measured_pages: number;
  graded_pages: number;
  /** Groups with a measured page, of all groups. */
  groups_measured: number;
  groups_total: number;
  /** Graded pages in groups with a measured page. */
  covered_pages: number;
  /** The floors that withheld Readable as a range; none when it is a point. */
  below_floor: ReadableFloors;
  /** The groups the large-group floor names, largest first (ties by key); none when it does not hold. */
  large_groups: ShortGroup[];
}

export interface ReadablePointPage {
  url: string;
  template_key: string;
  /** Null when the page was not rendered, or was rendered and not measured. */
  text_share: number | null;
}

export interface ReadablePoint {
  /** One per page, in the order given, for grade/readable.ts `readableScore`. */
  inputs: ReadablePage[];
  sample: ReadableSample;
  /** Each page's group, by URL. */
  groups: Map<string, string>;
  /** The share over the groups; null when no page was measured. */
  site_text_share: number | null;
  estimate: SiteEstimate;
}

/** A Readable group's graded pages, and how many of them have a measured share. */
export interface GroupCount {
  pages: number;
  measured: number;
}

/**
 * The floors over the groups, and the groups the large-group floor names, largest first (ties by key).
 * One reading for the grade and for the replacement renders (render/group-sample.ts
 * `selectReplacements`), which stop when no floor holds.
 */
export function floorsOf(groups: ReadonlyMap<string, GroupCount>): {
  below_floor: ReadableFloors;
  short: ShortGroup[];
} {
  let n = 0;
  let measured = 0;
  let covered = 0;
  for (const g of groups.values()) {
    n += g.pages;
    measured += g.measured;
    if (g.measured > 0) covered += g.pages;
  }
  const short = [...groups]
    .filter(
      ([, g]) =>
        g.pages >= READABLE_FLOOR.large_group_share * n &&
        g.measured < Math.min(READABLE_FLOOR.large_group_min_measured, g.pages),
    )
    .map(([key, g]) => ({ key, pages: g.pages, measured: g.measured }))
    .sort((a, b) => b.pages - a.pages || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return {
    below_floor: {
      coverage: n === 0 || covered / n < READABLE_FLOOR.min_covered_share,
      renders: measured < READABLE_FLOOR.min_measured_pages && n - covered > 0,
      large_group: short.length > 0,
    },
    short,
  };
}

const median = (xs: readonly number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 === 1 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
};

const clamp = (x: number): number => Math.min(1, Math.max(0, x));

export function readablePoint(pages: readonly ReadablePointPage[]): ReadablePoint {
  const groups = readableGroups(pages);
  const groupOf = (p: ReadablePointPage) => groups.get(p.url)!;
  const estimate = siteEstimate(
    pages.map((p) => ({ template_key: groupOf(p), text_share: p.text_share })),
    'group',
  );
  const byGroup = new Map<string, { pages: number; shares: number[] }>();
  for (const p of pages) {
    const g = byGroup.get(groupOf(p)) ?? { pages: 0, shares: [] };
    g.pages += 1;
    if (p.text_share !== null) g.shares.push(clamp(p.text_share));
    byGroup.set(groupOf(p), g);
  }
  const covered = [...byGroup.values()]
    .filter((g) => g.shares.length > 0)
    .reduce((n, g) => n + g.pages, 0);
  const n = pages.length;
  const { below_floor, short } = floorsOf(
    new Map([...byGroup].map(([k, g]) => [k, { pages: g.pages, measured: g.shares.length }])),
  );
  const share = estimate.site_text_share;
  const point = !below_floor.coverage && !below_floor.renders && !below_floor.large_group;
  const fill = point && share !== null ? share : null;
  // Withheld, a group with no measured page, and a large group measured on too few pages, carry no
  // value: Readable's range counts their pages at 0 and at 1.
  const unsure = new Set(short.map((g) => g.key));
  const value = new Map(
    [...byGroup].map(([k, g]) => [
      k,
      g.shares.length > 0 && !unsure.has(k) ? median(g.shares) : fill,
    ]),
  );
  // A template whose pages fall in more than one group is keyed per group (see the header).
  const groupsOfTemplate = new Map<string, Set<string>>();
  for (const p of pages) {
    const s = groupsOfTemplate.get(p.template_key) ?? new Set<string>();
    s.add(groupOf(p));
    groupsOfTemplate.set(p.template_key, s);
  }
  const inputs = pages.map((p) => ({
    template_key:
      groupsOfTemplate.get(p.template_key)!.size > 1
        ? `${p.template_key} in ${groupOf(p)}`
        : p.template_key,
    text_share: value.get(groupOf(p))!,
  }));
  return {
    inputs,
    sample: {
      measured_pages: estimate.measured_pages,
      graded_pages: n,
      groups_measured: estimate.templates_measured,
      groups_total: estimate.templates_total,
      covered_pages: covered,
      below_floor,
      large_groups: short,
    },
    groups,
    site_text_share: share,
    estimate,
  };
}
