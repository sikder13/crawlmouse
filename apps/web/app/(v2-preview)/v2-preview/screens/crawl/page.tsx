import { LiveCrawl, type LiveCrawlProps } from '../../../../audit/[id]/_crawl/LiveCrawl';
import { previewOnly } from '../../_preview/guard';
import { CrawlPreview, type CrawlSearchParams } from '../../_preview/CrawlPreview';

/** Nobody's check: its stream and cancel routes answer only where a test stands in for them. */
const LIVE_ID = '00000000-0000-4000-8000-0000000000a2';

/** `live=large`: a large audit's row, over 1,000 pages into its crawl (issue #618). */
const LARGE: { host: string; stored: NonNullable<LiveCrawlProps['stored']> } = {
  host: 'large.lab.crawlmouse.com',
  stored: {
    pages_crawled: 1050,
    links_found: 21_340,
    steps: [
      { phase: 'robots_and_sitemap', state: 'done' },
      { phase: 'homepage', state: 'done' },
      { phase: 'crawl', state: 'now' },
      { phase: 'crawler_tests', state: 'next' },
      { phase: 'without_js', state: 'next' },
      { phase: 'grading', state: 'next' },
    ],
  },
};

type SearchParams = Promise<Awaited<CrawlSearchParams> & { live?: string }>;

export default function CrawlScreenPreview(props: { searchParams: SearchParams }) {
  // The guard runs first, before anything is read from the request.
  previewOnly();
  return <Preview searchParams={props.searchParams} />;
}

/** The replay or, with `live`, the screen as a real check's page has it, its Cancel control working. */
async function Preview({ searchParams }: { searchParams: SearchParams }) {
  const { live } = await searchParams;
  if (live === 'large') return <LiveCrawl checkId={LIVE_ID} {...LARGE} />;
  if (live !== undefined) {
    return <LiveCrawl checkId={LIVE_ID} host="shop.example" />;
  }
  return <CrawlPreview name="bad-site" searchParams={searchParams} />;
}
