import { entry, type SegmentInventoryEntry } from './types';

/** What Readable without JavaScript reads from the check. */
export const NOJS_INVENTORY: SegmentInventoryEntry[] = [
  entry(
    'nojs-site-share',
    ['nojs'],
    'Text without JavaScript, site-wide: the pill and the first tile',
    ['checks[].without_js.site_text_share'],
  ),
  entry(
    'nojs-render-cap',
    ['nojs'],
    'How many of the rendered pages behind the share reached the render cap, and that cap',
    [
      'checks[].without_js.reached_render_cap.pages',
      'checks[].without_js.reached_render_cap.of',
      'checks[].without_js.reached_render_cap.cap_ms',
    ],
  ),
  entry(
    'nojs-readable-sample',
    ['nojs'],
    'What Readable was measured on (pages and groups), and the floor that withheld it as a range',
    [
      'checks[].without_js.readable.measured_pages',
      'checks[].without_js.readable.graded_pages',
      'checks[].without_js.readable.groups_measured',
      'checks[].without_js.readable.groups_total',
      'checks[].without_js.readable.covered_pages',
      'checks[].without_js.readable.below_floor.coverage',
      'checks[].without_js.readable.below_floor.renders',
      'checks[].without_js.readable.below_floor.large_group',
      'checks[].without_js.readable.large_groups[].key',
      'checks[].without_js.readable.large_groups[].pages',
      'checks[].without_js.readable.large_groups[].measured',
    ],
  ),
  entry(
    'nojs-rows',
    ['nojs'],
    // A page is listed when it has a measurement (`without_js`), in or out of the crawler sample
    // (CTO note 110): the page no longer reads `sampled`.
    'Each measured page: its words without and with JavaScript, share and state',
    [
      'page_results[].without_js.raw_words',
      'page_results[].without_js.rendered_words',
      'page_results[].without_js.text_share',
      'page_results[].without_js.state',
      'page_results[].without_js',
    ],
  ),
  entry(
    'nojs-measured',
    ['nojs'],
    'The measured set: pages sampled, of pages found, and the sample’s limit',
    [
      'checks[].coverage.pages_sampled',
      'checks[].coverage.pages_discovered',
      'checks[].coverage.sample_strategy.max_pages',
    ],
  ),
  entry('nojs-template', ['nojs'], 'Pages sharing the thin template', [
    'checks[].coverage.templates[].pages',
  ]),
  entry(
    'nojs-readers',
    ['nojs'],
    'Which AI crawlers read the server’s HTML, and which are still kept out',
    ['checks[].crawlers[].verdict'],
  ),
  entry(
    'nojs-evidence',
    ['nojs'],
    'What the server sent beside what a browser shows, for the selected page',
    ['access_tests[].body_excerpt', 'access_tests[].word_count', 'access_tests[].tested_at'],
  ),
  entry('nojs-tested', ['nojs'], 'When the pages were measured', ['checks[].tested_at']),
  entry('nojs-fix', ['nojs'], 'The open fix: title and effect', [
    'fixes[].title',
    'fixes[].effect',
  ]),
];
