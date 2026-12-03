import {
  canonicalizeUrl,
  MAX_TEMPLATE_KEY_LENGTH,
  MAX_URL_LENGTH,
} from '@crawlmouse/engine/worker';
import { z } from 'zod';
import { HttpUrlSchema, IdSchema, TemplateKeySchema } from '@crawlmouse/types/v2';
import { FLOOR_GAP_MS } from '../politeness/limiter.js';
import { MAX_BACKOFF_GAP_MS } from '../politeness/sites.js';

/**
 * The body of POST /batch. Strict: an unknown field is refused, so a caller cannot believe it set an
 * option the worker does not have. The three budgets are required; there are no defaults.
 */

export const MAX_URLS_PER_BATCH = 50;
export const BUDGET_CEILINGS = {
  max_requests: 5000,
  max_bytes: 256 * 1024 * 1024,
  max_seconds: 1800,
} as const;

const BudgetSchema = z.strictObject({
  max_requests: z.int().min(1).max(BUDGET_CEILINGS.max_requests),
  max_bytes: z.int().min(1).max(BUDGET_CEILINGS.max_bytes),
  max_seconds: z.int().min(1).max(BUDGET_CEILINGS.max_seconds),
});

const UrlSchema = HttpUrlSchema.max(MAX_URL_LENGTH);
/** A URL listed twice would be fetched twice; compared as the crawl compares pages (fragment, host case and the rest). */
const distinct = (urls: readonly string[]): boolean =>
  new Set(urls.map((u) => (URL.canParse(u) ? canonicalizeUrl(u) : u))).size === urls.length;
const common = {
  check_id: IdSchema,
  site_id: IdSchema,
  batch: z.int().min(0).max(1_000_000),
  /** Single use: a nonce the worker has seen is refused. */
  nonce: z.string().regex(/^[A-Za-z0-9_-]{16,128}$/),
  jwt: z.string().min(1).max(4096),
  budget: BudgetSchema,
  /**
   * R1, owner choice (a): sent on a continuation's batches only. The batch's sites are paced at least
   * this far apart (`Sites.pace`), from the limiter's floor up to the slowest pace a run of 429s
   * reaches. Absent, the batch runs as a first run's does.
   */
  pace: z
    .strictObject({ min_gap_ms: z.int().min(FLOOR_GAP_MS).max(MAX_BACKOFF_GAP_MS) })
    .optional(),
};

export const BatchRequestSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('crawl'),
    ...common,
    urls: z.array(UrlSchema).min(1).max(MAX_URLS_PER_BATCH).refine(distinct, 'duplicate URL'),
  }),
  z.strictObject({
    kind: z.literal('access'),
    ...common,
    pages: z
      .array(
        z.strictObject({
          url: UrlSchema,
          template_key: TemplateKeySchema.max(MAX_TEMPLATE_KEY_LENGTH),
        }),
      )
      .min(1)
      .max(MAX_URLS_PER_BATCH)
      .refine((pages) => distinct(pages.map((p) => p.url)), 'duplicate URL'),
  }),
]);

export type BatchRequest = z.infer<typeof BatchRequestSchema>;

export const batchIdOf = (r: Pick<BatchRequest, 'check_id' | 'batch'>): string =>
  `${r.check_id}:${r.batch}`;

export const urlsOf = (r: BatchRequest): string[] =>
  r.kind === 'crawl' ? r.urls : r.pages.map((p) => p.url);
