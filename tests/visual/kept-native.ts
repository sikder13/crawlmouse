/**
 * Data only, so a unit test can import it without Playwright.
 *
 * Issue #425 (Phase 1b): the eight kept pages drawn natively on v2. kept-native-v2.spec.ts draws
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
