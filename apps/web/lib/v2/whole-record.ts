/**
 * A fixture's check with a page row for each page it crawled. The fixtures hold a few page rows of
 * each check and say how many they leave out (`withheld`), while a stored check holds a row per page
 * crawled. A preview that counts over the rows needs them all, or it counts the sample (issue #532:
 * "16 pages" on a site of 214).
 *
 * The rows added are the pages the check's recording crawls (synthesise.ts), at the URLs the link map
 * draws. Each copies a row the fixture holds, of its template when there is one, and is a plain page
 * at its own address. It is found in the sitemap, as the recording's crawl order is the sitemap's,
 * unless only JavaScript leads to it. The rows the fixture holds are kept as they are. An added row
 * is not marked as an orphan: the orphan table says which orphans the fixture lists.
 */
import type { FixtureDataset, PageResult } from '@crawlmouse/types/v2';
import { findCheck, templateOf } from './fixtures';
import { RECORDING_NAMES, recording, recordingSpec } from './recordings';

export function wholeRecord(d: FixtureDataset, checkId: string): FixtureDataset {
  const name = RECORDING_NAMES.find((n) => {
    const spec = recordingSpec(n);
    return spec.check_id === checkId && !spec.shape_check_id;
  });
  const coverage = findCheck(d, checkId).coverage;
  if (!name || !coverage) return d;
  const held = d.page_results.filter((p) => p.check_id === checkId);
  const models = held.length ? held : d.page_results;
  const keys = coverage.templates.map((t) => t.template_key);
  const { events } = recording(name);
  const jsOnly = new Set(
    events.flatMap((e) => (e.type === 'page_classified' && e.as === 'js_only' ? [e.url] : [])),
  );
  const have = new Set(held.map((p) => p.url));
  const added = events
    .flatMap((e) =>
      e.type === 'page_fetched' && e.purpose === 'crawl' && !have.has(e.url) ? [e] : [],
    )
    .filter((_, i) => i < coverage.pages_crawled - held.length)
    .map(({ url, status }): PageResult => {
      const template_key = templateOf(keys, url);
      const model = models.find((p) => p.template_key === template_key) ?? models[0]!;
      return {
        ...model,
        check_id: checkId,
        url,
        template_key,
        status_code: status,
        is_orphan: false,
        js_only: jsOnly.has(url),
        found_via: jsOnly.has(url) ? 'javascript' : 'sitemap',
        sitemap_lastmod: null,
        suggested_parent_url: null,
        final_url: url,
        redirect: { hops: [], loop: false },
        canonical_declared: { href: url, url },
      };
    });
  return { ...d, page_results: [...d.page_results, ...added] };
}
