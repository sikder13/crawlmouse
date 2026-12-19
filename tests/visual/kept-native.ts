/**
 * Data only, so a unit test can import it without Playwright.
 *
 * Issue #425 (Phase 1b): the eight kept pages drawn natively on v2. safety-net.spec.ts draws
 * their baselines at the four widths visual.spec.ts does not (it draws 1280 and 390), light and
 * dark, as blog-v2.spec.ts does for Phase 1a's pages (issue #424).
 */
export const PHASE_1B_SLUGS = [
  'ai-readiness-checker',
  'status',
  'privacy',
  'terms',
  'aup',
  'subprocessors',
  'bot',
  'takedown',
] as const;

/** The four test widths visual.spec.ts does not draw; with its 1280 and 390, the six. */
export const EXTRA_WIDTHS = [800, 1024, 1180, 1440] as const;

/**
 * The subprocessors table's scroll region. It shades the edge it continues past (Table `shade`):
 * ScrollRegion sets `data-v2-more-end` on it in an effect, after hydration, some 500 ms after load
 * under `next dev`.
 */
export const SUBPROCESSORS_SCROLL = '[data-v2-subprocessors] [data-v2-scroll-region]';

/**
 * The per-pixel colour threshold the subprocessors captures compare with. Playwright's default,
 * 0.2, counts a pixel as changed only past a YIQ distance of 0.2 of the largest. The table's edge
 * shade is `--v2-table-shade` (the text colour at 22%) fading to nothing over 14px, and none of its
 * columns passes that distance on either theme's surface, so a capture with the shade matched a
 * baseline without it (legal-screens.test.tsx works the distances out from tokens.css). At this
 * threshold most of the strip's columns count, which on the 390px page is more pixels than the
 * 0.2% the config allows. It is stricter than the default, not looser.
 */
export const SHADE_THRESHOLD = 0.05;
