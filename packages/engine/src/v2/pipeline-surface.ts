/**
 * The part of the engine the check pipeline (CC-20b, apps/web/lib/v2/pipeline) uses, published as
 * `@crawlmouse/engine/v2/pipeline`. Like `./worker`, it loads no module that imports crawlee: the
 * package root re-exports the v1 crawler, which does.
 */
export {
  assemble,
  buildCheck,
  buildCheckWithStatus,
  decideContinue,
  DETECTORS_RUN,
  answeredAt,
  askedAs,
  nextCrawlBatch,
  readBatches,
  renderCandidates,
  sample,
  serialiseBuilt,
  testedPages,
  SUMMARY_BYTES,
} from './build/index.js';
export type {
  Assembled,
  BuildInput,
  BuiltCheck,
  ContinueDecision,
  DiffInputs,
  PhaseSummary,
  Sample,
  SampledPage,
  Seed,
  StatusDecision,
} from './build/index.js';
export { nothingReadReason } from './build/nothing-read.js';
// The fixes one stored crawl batch already shows, for the waiting screen (apps/web stream.ts).
export { earlyFindings, type EarlyFinding } from './build/early.js';
export {
  boundedEdges,
  LARGE_CHECK_OTHER_EDGES_PER_PAGE,
  MAX_CHECK_EDGES,
  MAX_OTHER_EDGES_PER_PAGE,
  MAX_OWN_EDGES,
  noEdgesKept,
  otherEdgesPerPage,
  OwnEdgesOverBound,
  ownEdgeBound,
  rowAddresses,
  type EdgesKept,
} from './build/edge-scope.js';
export type { Baselines, CheckSide } from './diff/types.js';
export { stableId } from './diff/ids.js';
export { GRADE_VERSION } from './grade/weights.js';
// The Readable-point switch (CTO note 058): the version a check is created at, on or off.
export {
  gradeVersionFor,
  isReadablePoint,
  READABLE_FLOOR,
  READABLE_POINT_GRADE_VERSION,
} from './build/readable-point.js';
// The AI-letter switch (CTO notes 058 and 061): the version a check is created at under both switches.
export {
  AI_LETTER_GRADE_VERSION,
  gradeVersionOf,
  isAiLetter,
  READABLE_POINT_AI_LETTER_GRADE_VERSION,
} from './build/grade-versions.js';
// The AI letter from Access, Readable and Signals, for a view that shows a stored example's letter.
export { aiLetter, AI_LETTER_OUT_OF, AI_LETTER_PARTS } from './build/ai-letter.js';
// Which fix each content check opens, for the fixture tests that hold the examples to it.
export { CONTENT_CHECKS } from './content/checks.js';
export { renderCheck, inFlightFromEnv } from './render/run.js';
export type { NotRenderedReason, RenderOutcome } from './render/run.js';
export {
  FULL_RENDER_CHUNK_PAGES,
  FULL_RENDER_MAX_BROWSER_MS,
  FULL_RENDER_MAX_PAGES,
  FULL_RENDER_PAGE_RESERVE_MS,
  fullRenderPlan,
  failedFullRenderSummary,
  fullRenderSummary,
  mergeFullRender,
} from './render/full.js';
export type { FullRenderSummary } from './render/full.js';
export { readableGroups } from './render/readable-groups.js';
export { clientFromEnv, REQUEST_TIMEOUT_MS } from './render/client.js';
export { capsFromEnv } from './render/budget.js';
export type { DailyBudget } from './render/budget.js';
export type { JsTextState } from './render/state.js';
export { checkMap } from './layout/check-map.js';
export type { MapDrawing } from './layout/check-map.js';
// F-11: a check's external links, and the probe that asks each whether it answers.
export {
  EXTERNAL_SAMPLE_PAGES,
  MAX_EXTERNAL_PROBES,
  planExternalLinks,
} from './external-links/collect.js';
export type {
  ExternalLink,
  ExternalLinkBatch,
  ExternalLinkPlan,
} from './external-links/collect.js';
export {
  EXTERNAL_RESULTS,
  EXTERNAL_WHYS,
  NOT_REACHED,
  probeExternalLinks,
} from './external-links/probe.js';
export type { ExternalOutcome, ExternalResult, ExternalWhy } from './external-links/probe.js';
export { safeFetch } from '../safe-fetch.js';
export {
  discoverSitemaps,
  parseSitemapEntries,
  parseSitemapUrls,
  type RobotsStatus,
} from '../sitemap.js';
export { canonicalizeUrl } from '../url-canonical.js';
export { templateKeyFor } from '../analysis/template-key.js';
// The fix page reads these two (apps/web/lib/v2/view): why a fix type has no packet, and which
// framework a check's stack puts first.
export { PACKETS } from './packets/registry.js';
export { frameworkOf } from './packets/stack.js';
// The research ledger's writer (apps/web/lib/v2/ledger) reads these: robots.txt as the build read it
// and each crawler's group in it, the without-JS state, and the registry's robots tokens.
export { robotsText } from './build/record.js';
export { parseRobotsTxt } from '../robots.js';
export type { ParsedRobots, RobotsRules } from '../robots.js';
export { jsTextState } from './render/state.js';
export { CRAWLER_REGISTRY_V2 } from './crawler-registry.js';
