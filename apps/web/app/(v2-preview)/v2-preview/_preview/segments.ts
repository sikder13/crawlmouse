/**
 * What each segment preview renders, from the contract fixtures: each of the six segments for each
 * fixture's first audit (the checks the Result previews show, so a door and its segment agree),
 * and Changes for two later checks that found changes. Kept apart from the pages so a test renders
 * exactly what a page renders.
 */
import { fixture, type FixtureName } from '../../../../lib/v2/fixtures';
import { CHECKS } from '../../../../lib/v2/recordings';
import { accessView } from '../../../../lib/v2/view/segment/access';
import { changesView } from '../../../../lib/v2/view/segment/changes';
import { contentView } from '../../../../lib/v2/view/segment/content';
import type {
  SegmentHrefs,
  SegmentKey,
  SegmentOptions,
} from '../../../../lib/v2/view/segment/frame';
import type { ExternalLinksCheck } from '../../../../lib/v2/pipeline/external-links';
import { externalLinksView } from '../../../../lib/v2/view/segment/external-links';
import { linksView } from '../../../../lib/v2/view/segment/links';
import { nojsView } from '../../../../lib/v2/view/segment/nojs';
import { signalsView } from '../../../../lib/v2/view/segment/signals';
import { structureView } from '../../../../lib/v2/view/segment/structure';

type ExternalOutcome = NonNullable<ExternalLinksCheck['links'][number]['outcome']>;

export type SegmentVariant = 'bad-site' | 'clean' | 'challenged';

/** The Changes previews of checks after the first: changes found, and who was told. */
export type ChangesHistory = 'history' | 'challenged-history';

interface Source {
  fixture: FixtureName;
  check: string;
  /** The page's path after the segment's own: '' for the bad site. */
  suffix: string;
  /** The Result preview of the same check: the "Overview" tab. */
  overview: string;
  asFirstSeen: boolean;
}

export const SEGMENT_SOURCES: Record<SegmentVariant, Source> = {
  'bad-site': {
    fixture: 'bad-site',
    check: CHECKS.badFirstAudit,
    suffix: '',
    overview: '/v2-preview/screens/result',
    asFirstSeen: true,
  },
  clean: {
    fixture: 'clean-site',
    check: CHECKS.cleanFirstAudit,
    suffix: '/clean',
    overview: '/v2-preview/screens/result/clean',
    asFirstSeen: false,
  },
  challenged: {
    fixture: 'challenged-site',
    check: CHECKS.challengedFirstAudit,
    suffix: '/challenged',
    overview: '/v2-preview/screens/result/challenged',
    asFirstSeen: false,
  },
};

export const HISTORY_SOURCES: Record<ChangesHistory, { fixture: FixtureName; check: string }> = {
  /** example-outfitter.com's weekly check that found the robots.txt change (FACTS dashboard day). */
  history: { fixture: 'bad-site', check: 'c0000000-0000-4000-8000-000000000006' },
  /** granitepeak.example's re-check after a fix, which found the product text fall. */
  'challenged-history': {
    fixture: 'challenged-site',
    check: 'c0000000-0000-4000-8000-0000000000ca',
  },
};

/** Previews on a fixture of their own, not a variant's: the path's last part, and what it shows. */
export const OWN_SOURCES: Record<'built' | 'external', { fixture: FixtureName; check: string }> = {
  /** The check builder's one check (CC-20a), read from the fixture rather than repeated here. */
  built: { fixture: 'built-site', check: fixture('built-site').checks[0]!.id },
  /** The same check as a Pro account's Links page shows it, with EXTERNAL_SAMPLE (F-11). */
  external: { fixture: 'built-site', check: fixture('built-site').checks[0]!.id },
};

export const segmentPath = (key: SegmentKey, suffix = '') =>
  `/v2-preview/screens/segment/${key}${suffix}`;

/**
 * The link-map explorer of each variant: the bad site's opens on its hubs, with every page one
 * click on; the other two sites' records hold too few pages to find hubs in, so both open on every
 * page.
 */
export const MAP_PATHS: Record<SegmentVariant, { hubs: string; all: string }> = {
  'bad-site': { hubs: '/v2-preview/screens/map', all: '/v2-preview/screens/map/all' },
  clean: { hubs: '/v2-preview/screens/map/clean', all: '/v2-preview/screens/map/clean' },
  challenged: {
    hubs: '/v2-preview/screens/map/challenged',
    all: '/v2-preview/screens/map/challenged',
  },
};

/** The tabs, the back and next links and the explorer of a variant: its own pages, and its Result. */
export function segmentHrefs(variant: SegmentVariant): SegmentHrefs {
  const { suffix, overview } = SEGMENT_SOURCES[variant];
  return { overview, segment: (k) => segmentPath(k, suffix), map: MAP_PATHS[variant] };
}

const options = (variant: SegmentVariant): SegmentOptions => ({
  asFirstSeen: SEGMENT_SOURCES[variant].asFirstSeen,
  hrefs: segmentHrefs(variant),
});

const source = (variant: SegmentVariant) => {
  const s = SEGMENT_SOURCES[variant];
  return [fixture(s.fixture), s.check] as const;
};

export const SEGMENT_PREVIEWS = {
  access: (v: SegmentVariant) => accessView(...source(v), options(v)),
  nojs: (v: SegmentVariant) => nojsView(...source(v), options(v)),
  structure: (v: SegmentVariant) => structureView(...source(v), options(v)),
  links: (v: SegmentVariant) => linksView(...source(v), options(v)),
  content: (v: SegmentVariant) => contentView(...source(v), options(v)),
  signals: (v: SegmentVariant) => signalsView(...source(v), options(v)),
  changes: (v: SegmentVariant) => changesView(...source(v), options(v)),
} satisfies Record<SegmentKey, (v: SegmentVariant) => unknown>;

/**
 * Links and pages on the check builder's site (CC-20a), which has a page answering 404, titles
 * and a description shared by several pages, and pages with no description. Its site has no other
 * preview, so its tabs link nowhere.
 */
export function linksBuiltPreview() {
  const { fixture: name, check } = OWN_SOURCES.built;
  return linksView(fixture(name), check);
}

/**
 * An external links check written for the preview (F-11): each result it can store, a list longer
 * than the table shows at once, more links found than an audit asks, and links left out.
 */
export function externalSample(origin: string): ExternalLinksCheck {
  const outcome = (
    result: ExternalOutcome['result'],
    rest: Partial<ExternalOutcome> = {},
  ): ExternalOutcome => ({ result, status: null, redirects: 0, why: null, ...rest });
  const link = (url: string, pages: number, o: ExternalOutcome) => ({
    url,
    source_pages: pages,
    sample_pages: ['/', '/guide', '/pricing'].slice(0, pages).map((p) => `${origin}${p}`),
    outcome: o,
  });
  const shown = [
    link('https://partner.example/spring-offer', 41, outcome('broken_4xx', { status: 404 })),
    link('https://status.vendor.example/', 38, outcome('broken_5xx', { status: 503 })),
    link('https://old-forum.example/thread/1182', 12, outcome('unreachable', { why: 'dns' })),
    link('https://slow.example/report.pdf', 9, outcome('unreachable', { why: 'timeout' })),
    link('http://closed.example:8443/', 4, outcome('unreachable', { why: 'connection' })),
    link(
      'http://news.example/2019/a-very-long-article-address-that-has-to-break-inside-its-column-on-a-phone?ref=newsletter&utm_source=site',
      3,
      outcome('redirect_chain', { status: 200, redirects: 3 }),
    ),
    link('https://social.example/ourpage', 2, outcome('broken_4xx', { status: 403 })),
    ...Array.from({ length: 5 }, (_, i) =>
      link(`https://directory.example/listing/${i + 1}`, 1, outcome('broken_4xx', { status: 410 })),
    ),
    ...Array.from({ length: 2 }, (_, i) =>
      link(`https://late.example/${i + 1}`, 1, outcome('not_checked', { why: 'not_reached' })),
    ),
    link('http://10.0.0.4/', 1, outcome('not_checked', { why: 'refused_address' })),
  ];
  const ok = Array.from({ length: 500 - shown.length }, (_, i) =>
    link(`https://ok.example/${i + 1}`, 1, outcome('ok', { status: 200 })),
  );
  return { version: 1, state: 'done', found: 612, not_kept: 27, links: [...shown, ...ok] };
}

/** Links and pages on the check builder's site, with the external links card of a paid account. */
export function linksExternalPreview() {
  const { fixture: name, check } = OWN_SOURCES.external;
  const d = fixture(name);
  const site = d.sites.find((s) => s.id === d.checks.find((c) => c.id === check)!.site_id)!;
  return {
    data: linksView(d, check),
    external: externalLinksView(externalSample(`https://${site.host}`), site.host),
  };
}

/** Changes for a later check: its site's own pages are not previewed, so the links go to "#". */
export function changesHistoryPreview(name: ChangesHistory) {
  const s = HISTORY_SOURCES[name];
  return changesView(fixture(s.fixture), s.check);
}
