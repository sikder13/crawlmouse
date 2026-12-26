/**
 * Final-LinkMap (the link-map explorer): where the rebuilt page's text differs from the locked
 * HTML, and why. Applied in order by the lock comparison (__tests__/v2/link-map.test.tsx).
 */
import type { Addition, CopyChange } from '../copy-registry';

/** The control that opens the map, and what a page says where there is none to show (issue #526). */
export const LINK_MAP_COPY = {
  open: 'Open link map',
  heading: 'Link map',
  /** A site with no finished check. */
  noResult: 'No link map until a check finishes',
  noneServed: 'No page was served, so there is no link map.',
  nothingToDraw:
    'This audit holds no page a link path from the homepage reaches, and no orphan or JavaScript-only page, so there is no link map to draw.',
  notStored: 'No drawing was stored with this audit. The link map is laid out when you open it.',
  loading: 'Drawing the link map.',
  noCanvas: 'This browser could not draw the link map. List view shows every page on it.',
} as const;

export const LINK_MAP_CHANGES: CopyChange[] = [
  {
    screen: 'link-map',
    kind: 'a11y',
    locked: '+ − Fit',
    rendered: '+ Fit',
    source:
      'axe color-contrast, undecided ("Element content contains only non-text characters", nonBmp) on the U+2212 minus: the zoom-out button draws its minus as a bar and is named "Zoom out" by its label.',
  },
  {
    screen: 'link-map',
    kind: 'fixture',
    locked:
      'Zoomed to the hubs and their neighbours, 66 of 214; zoom in for the rest. Select a page to see what links to it, what it links to, and which crawlers reach it. Orphans sit at the edge with no line in.',
    rendered:
      'Zoomed to the hubs and their neighbours, 8 of 214. The audit’s record holds 16 of its 214 pages and 11 of its 779 links, so the hubs are found among those. Select a page to see what links to it, what it links to, and which crawlers reach it.',
    source:
      'The fixture’s record of this audit (`withheld`): 16 of its 214 pages and 11 of its 779 links. The engine’s hubsAndNeighbours finds 8 pages among them; no orphan is among those 8, so the sentence about orphans is left out. "Explore all 214" draws every page.',
  },
  {
    screen: 'link-map',
    kind: 'fixture',
    locked:
      '7 more Not linked: /products/ridge-footprint and /products/ridge-3p, its own accessories, both orphans',
    rendered: '7 more, not in this record',
    source:
      'The fixture’s record holds 5 of the page’s 12 links, so the rest are counted, not listed. The contract has no field relating an orphan to the page it belongs beside, so "Not linked" is not shown (a contract follow-up).',
  },
  {
    screen: 'link-map',
    kind: 'facts',
    locked: 'Googlebot, Bingbot ● 200, 1,120 words',
    rendered: 'Googlebot, Bingbot allowed by robots.txt · renders 1,120 words',
    source:
      'FACTS B2 (Link map row): the search engines are read from robots.txt, not fetched; the word count is the page’s rendered text in the fixture’s record.',
  },
  {
    screen: 'link-map',
    kind: 'fixture',
    locked: 'OAI-SearchBot, ClaudeBot ▲ 200, 134 words GPTBot ■ 403 PerplexityBot ■ challenge',
    rendered: 'OAI-SearchBot allowed, thin 134 words Claude-SearchBot allowed, thin 134 words',
    source:
      'The fixture’s access tests for this page: two AI crawler requests, each with its verdict (FACTS I2: verdicts, not status codes) and word count. How many of the six the record holds is an addition.',
  },
  {
    screen: 'link-map',
    kind: 'facts',
    locked: 'Open the fix for this template',
    rendered:
      'Tested with tagged user agents from published IPs — crawlmouse.com/bot. Open the fix for this template',
    source: 'FACTS D1: one line under every crawler table (the Link map is named).',
  },
  {
    screen: 'link-map',
    kind: 'facts',
    locked: 'Crawlers that reach it 4 of 6 Crawlers that read its text 2 of 6',
    rendered: 'AI crawlers that reach it 4 of 6 AI crawlers that read its text 0 of 6',
    source:
      'FACTS I6: the six are the AI crawlers tested; Google and Bing are read from robots.txt, in their own row below. The fixture’s page record: none of the six reads this page’s text.',
  },
  {
    screen: 'link-map',
    kind: 'fixture',
    locked: 'page JavaScript-only orphan JavaScript-only link selected',
    rendered: 'page JavaScript-only JavaScript-only link selected',
    source:
      'The fixture’s record: none of the 8 pages drawn is an orphan, so the legend has no key for one (as the Structure page keys only what it draws).',
  },
  {
    screen: 'link-map',
    kind: 'ruling',
    locked: 'example-outfitter.com / Site structure / Link map',
    rendered: 'example-outfitter.com Site structure Link map',
    source:
      'V2R register, note 193 (release r3 layout and focus checks): the crumb is the tab pages’ breadcrumb list (PageHead, d1/092), its separators drawn by the stylesheet and not written as text. Beside the tabs, a phone squeezed the tab strip to 67px.',
  },
];

export const LINK_MAP_ADDITIONS: Addition[] = [
  {
    screen: 'link-map',
    what: 'How many of the AI crawlers’ requests for the selected page the record holds',
    source: 'OPERATING-RULES §10 (no silent truncation)',
  },
  {
    screen: 'link-map',
    what: '"Explore all 214": every page crawled, on its own page',
    source: 'CC-24 brief, scope 2',
  },
  {
    screen: 'link-map',
    what: 'The evidence class beside each crawler verdict in the selected page’s panel',
    source: 'CC-22 brief, scope 1 (as on every crawler verdict)',
  },
  {
    screen: 'link-map',
    what: 'The page list the keyboard walks (shown by "List view"), and a status line naming the selected page',
    source: 'CC-24 brief, scope 2 (keyboard model, announced details)',
  },
  {
    screen: 'link-map',
    what: 'What a pressed filter says: how many pages it counts, and how many of them are drawn',
    source: 'OPERATING-RULES §10 (no silent truncation)',
  },
];
