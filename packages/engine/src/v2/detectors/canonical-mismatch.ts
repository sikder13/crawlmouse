/**
 * canonical_mismatch: a crawled 200 page whose rel=canonical cannot be honoured, or that the site
 * links to under a URL that is not its canonical.
 *
 * Judged when the request for the page ended at the page itself (`PageFacts.final_url`): a page that
 * redirected carries the canonical of where it landed, and links to it are the redirect detector's.
 * A page that declares no canonical, or itself, is self-consistent. The canonical is broken when it
 * points to another host, to a URL robots.txt disallows for every search engine, to a URL that
 * redirects (a stopped 3xx, or a 200 that landed elsewhere) or is gone, or to a page that declares a
 * canonical elsewhere (not in canonical form). A target robots.txt kept our crawler from, and not
 * every search engine, is unread. A link to the page
 * from a crawled 200 page is a link under a non-canonical URL, unless the page is a query-string
 * variant of its canonical (`isQueryVariant`: a pricing selector's annual URL). Any proven condition decides;
 * otherwise an unread fact leaves the record indeterminate, and "nothing links here" needs
 * `absenceUnproven` (scope.ts) to find nothing the crawl missed.
 *
 * At the fair-rules grade version (issue #595) a file gets no record: a URL whose path ends in one of
 * NON_PAGE_EXTENSIONS, or one the crawl's declaration requests asked for. A site that answers unknown
 * paths with its app shell serves `/llms.txt` as HTML with the shell's canonical, and that is no page
 * whose canonical is wrong.
 */
import { sameHostIgnoringWww } from '../../extract.js';
import {
  absenceUnproven,
  disallowedForSearch,
  goneRecords,
  goneStatus,
  isUnread,
  record,
  scopeOf,
  uncrawledRecords,
  type Scope,
} from './scope.js';
import type { Condition, Detection, DetectorInput, IndeterminateReason } from './types.js';

type TargetFinding = { condition: Condition } | { unknown: IndeterminateReason } | null;

const parse = (url: string): URL | null => {
  try {
    return new URL(url);
  } catch {
    return null;
  }
};

/**
 * The path endings that name a file, not a page: data and text files, documents, images, media, fonts
 * and archives. `js` is not one of them: pages are named for libraries (`/wiki/Node.js`).
 */
export const NON_PAGE_EXTENSIONS: ReadonlySet<string> = new Set(
  (
    'txt xml json jsonld rss atom rdf csv tsv yaml yml webmanifest map css mjs ' +
    'pdf doc docx xls xlsx ppt pptx odt ods odp rtf epub ics ' +
    'jpg jpeg png gif svg webp avif ico bmp tif tiff mp3 m4a wav ogg flac mp4 webm mov avi mkv ' +
    'woff woff2 ttf otf eot zip gz tar rar 7z dmg exe pkg apk'
  ).split(' '),
);

/** Whether the URL's path ends in one of NON_PAGE_EXTENSIONS, whatever its case. */
export function hasNonPageExtension(url: string): boolean {
  const ending = /[^/]\.([a-z0-9]+)\/?$/i.exec(parse(url)?.pathname ?? '');
  return ending !== null && NON_PAGE_EXTENSIONS.has(ending[1]!.toLowerCase());
}

/**
 * The page is a query-string variant of its canonical: the same host and path, differing only in the
 * query (a pricing selector's `?billing=annual`, a sort or a filter). Linking to such a variant is how
 * the selector works, so a link to it is not a link under a non-canonical URL to change (S-07).
 */
export function isQueryVariant(page: string, target: string): boolean {
  const from = parse(page);
  const to = parse(target);
  if (from === null || to === null || from.search === '') return false;
  return (
    from.protocol === to.protocol &&
    sameHostIgnoringWww(from, to) &&
    from.pathname === to.pathname &&
    from.search !== to.search
  );
}

/** What the canonical's target shows: a broken canonical, an unread fact, or nothing wrong. */
function judgeTarget(page: string, target: string, s: Scope): TargetFinding {
  const to = parse(target);
  if (to === null) return { unknown: 'canonical_not_read' };
  if (!sameHostIgnoringWww(to, new URL(page))) return { condition: 'canonical_cross_host' };
  // The crawled page that answered at the target: the target itself, or a page that landed there.
  const at = s.resolve(target);
  const result = s.page.get(at);
  if (result === undefined) {
    const blocked = s.disallowed.get(target);
    if (blocked !== undefined && disallowedForSearch(blocked)) {
      return { condition: 'canonical_target_disallowed' };
    }
    return { unknown: 'canonical_target_not_fetched' };
  }
  // The verdicts on a row are for the URL that row requested: only the target's own row has them. A
  // target that is only where another request landed has none recorded.
  if (at === target && disallowedForSearch(result.robots_search)) {
    return { condition: 'canonical_target_disallowed' };
  }
  if (isUnread(result.status_code)) return { unknown: 'canonical_target_not_read' };
  if (goneStatus(result) !== null) return { condition: 'canonical_target_gone' };
  // A redirect the crawl stopped at, or one it followed (a 200 that landed somewhere else).
  if (result.status_code !== 200) return { condition: 'canonical_target_redirects' };
  const own = s.facts.get(at);
  const landed = own?.final_url ?? null;
  if (landed === null) return { unknown: 'canonical_not_read' };
  if (landed !== target) return { condition: 'canonical_target_redirects' };
  if (own?.canonical == null) return { unknown: 'canonical_not_read' };
  if (own.canonical.href !== null && own.canonical.href !== target) {
    return { condition: 'canonical_target_not_canonical' };
  }
  return null;
}

function judge(url: string, s: Scope): Detection | null {
  const facts = s.facts.get(url);
  const unread = { state: 'indeterminate', affected: [url], pages: [url] } as const;
  if (facts?.canonical == null || facts.final_url === null) {
    return record('canonical_mismatch', url, { ...unread, reason: 'canonical_not_read' });
  }
  if (facts.final_url !== url) return null;
  const target = facts.canonical.href;
  if (target === null || target === url) {
    return record('canonical_mismatch', url, {
      state: 'not_detected',
      affected: [url],
      pages: [url],
    });
  }
  const inbound = s.in.get(url) ?? [];
  const found = judgeTarget(url, target, s);
  const conditions: Condition[] = [];
  if (found !== null && 'condition' in found) conditions.push(found.condition);
  // A selector's variant linked from the site keeps its links: only a broken target is reported.
  if (inbound.length > 0 && !isQueryVariant(url, target)) {
    conditions.push('linked_under_non_canonical');
  }
  const at = s.resolve(target);
  const pages = s.page.has(at) ? [url, at] : [url];
  const base = { affected: [url], pages, edges: inbound, measured: inbound.length };
  if (conditions.length > 0) {
    return record('canonical_mismatch', url, { ...base, state: 'detected', conditions });
  }
  if (found !== null && 'unknown' in found) {
    return record('canonical_mismatch', url, {
      ...base,
      state: 'indeterminate',
      reason: found.unknown,
    });
  }
  const unproven = absenceUnproven(s);
  if (unproven !== null) {
    return record('canonical_mismatch', url, { ...base, state: 'indeterminate', reason: unproven });
  }
  return record('canonical_mismatch', url, { ...base, state: 'not_detected' });
}

export function detectCanonicalMismatch(input: DetectorInput): Detection[] {
  const s = scopeOf(input);
  const files = input.fair_rules && new Set(input.fair_rules.files);
  const isFile = (url: string) =>
    files !== undefined && (files.has(url) || hasNonPageExtension(url));
  return [
    ...s.ok.flatMap((url) => (isFile(url) ? [] : (judge(url, s) ?? []))),
    ...goneRecords('canonical_mismatch', s),
    ...uncrawledRecords('canonical_mismatch', s),
  ];
}
