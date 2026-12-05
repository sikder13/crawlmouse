/**
 * The Readable grouping (readable-design.md §2.1): which pages Readable and the group-aware render
 * pick treat as one, made after the crawl from the graded pages. The crawl's strata keep their own
 * template keys (analysis/template-key.ts, invariant I6); nothing here reaches them.
 *
 * A template key is a per-URL path shape, so a short literal last segment (`/plugins/akismet`) and a
 * top-level page (`/post-slug`) each stay a template of one page. Here:
 *
 *   - a page whose template key ends in a placeholder (`{slug}`, `{n}`, `{id}`, `{uuid}`) keeps it;
 *   - a page whose last path segment is literal joins its siblings as `<parent>/{page}` when its
 *     parent path has at least READABLE_GROUP_MIN_SIBLINGS graded children (`/` counts as a parent,
 *     so top-level pages can group as `/{page}`);
 *   - the home page, and a page whose parent has fewer children, keep their key.
 *
 * The grouping is a function of the set of pages: each URL is counted once and the order the pages
 * come in does not change it. It depends on the whole set, so the same URL can group differently in a
 * check that holds far fewer pages.
 */

/** A parent with this many graded children groups its literal-named children as `<parent>/{page}`. */
export const READABLE_GROUP_MIN_SIBLINGS = 5;

export interface GroupablePage {
  url: string;
  template_key: string;
}

/** The path's segments, as the URL writes them; none for the home page or a URL that does not parse. */
function segmentsOf(url: string): string[] {
  try {
    return new URL(url).pathname.split('/').filter(Boolean);
  } catch {
    return [];
  }
}

/** `/a/b` for `/a/b/c`, `/` for a top-level page, null for the home page. */
function parentOf(url: string): string | null {
  const segs = segmentsOf(url);
  return segs.length === 0 ? null : `/${segs.filter((_, i) => i < segs.length - 1).join('/')}`;
}

const endsInPlaceholder = (key: string): boolean => (key.split('/').at(-1) ?? '').includes('{');

/** Each page's Readable group key, by URL. */
export function readableGroups(pages: readonly GroupablePage[]): Map<string, string> {
  // A URL listed twice is one page; it keeps the template key that sorts first, whatever the order.
  const keyOf = new Map<string, string>();
  for (const p of pages) {
    const had = keyOf.get(p.url);
    if (had === undefined || p.template_key < had) keyOf.set(p.url, p.template_key);
  }
  const children = new Map<string, number>();
  for (const url of keyOf.keys()) {
    const parent = parentOf(url);
    if (parent !== null) children.set(parent, (children.get(parent) ?? 0) + 1);
  }
  const out = new Map<string, string>();
  for (const [url, key] of keyOf) {
    const parent = parentOf(url);
    const grouped =
      !endsInPlaceholder(key) &&
      parent !== null &&
      (children.get(parent) ?? 0) >= READABLE_GROUP_MIN_SIBLINGS;
    out.set(url, grouped ? `${parent === '/' ? '' : parent}/{page}` : key);
  }
  return out;
}
