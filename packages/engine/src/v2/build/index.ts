/**
 * The check builder (CC-20a): what CC-20b calls. `buildCheck` turns a check's batches into its rows;
 * `readBatches` + `assemble` give the planners what the check holds so far.
 */
export { assemble, SAMPLE_MAX_PAGES, type Assembled } from './assemble.js';
export { readBatches, refusedAt, stopRecorded, type Batches } from './batches.js';
export { buildCheck, buildCheckWithStatus, serialiseBuilt } from './build.js';
export { DETECTORS_RUN } from './diff.js';
export {
  answeredAt,
  askedAs,
  earlierRun,
  nextCrawlBatch,
  renderCandidates,
  sample,
  testedPages,
  type RenderPlan,
  type Sample,
  type SampledPage,
} from './plan.js';
export { PARTIAL_RULE, type StatusDecision } from './status.js';
export {
  CONTINUE_RULE,
  MAX_CONTINUATIONS,
  MIN_RESUME_MS,
  RETRY_AFTER_LIMIT_MS,
  decideContinue,
  type ContinueDecision,
  type ContinueKind,
} from './continue.js';
export { SUMMARY_BYTES } from './summaries.js';
export type { BuildInput, BuiltCheck, DiffInputs, PhaseSummary, Seed } from './types.js';
