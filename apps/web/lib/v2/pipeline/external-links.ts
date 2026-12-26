/**
 * The stored external links check (F-11): one JSON object per check in the evidence bucket, written
 * by steps/external-links.ts and read by the Links screen. No table holds any of it.
 */
import { z } from 'zod';
import { EXTERNAL_RESULTS, EXTERNAL_WHYS } from '@crawlmouse/engine/v2/pipeline';
import { gunzipJson } from './evidence';
import { evidencePath, type EvidenceOwner, type EvidenceStore } from './types';

const Count = z.int().min(0);

const OutcomeSchema = z.strictObject({
  result: z.enum(EXTERNAL_RESULTS),
  status: z.int().nullable(),
  redirects: Count,
  why: z.enum(EXTERNAL_WHYS).nullable(),
});

export const ExternalLinksCheckSchema = z.strictObject({
  version: z.literal(1),
  /** `running` while a link may still be asked; `done` once each link has its outcome. */
  state: z.enum(['running', 'done']),
  /** Distinct external URLs the check found, of which `links` holds the ones to ask. */
  found: Count,
  /** Links on pages that were not recorded, for lack of room. */
  not_kept: Count,
  links: z.array(
    z.strictObject({
      url: z.string(),
      source_pages: Count,
      sample_pages: z.array(z.string()),
      /** Null until the link has been asked. */
      outcome: OutcomeSchema.nullable(),
    }),
  ),
});

export type ExternalLinksCheck = z.infer<typeof ExternalLinksCheckSchema>;

/**
 * The stored external links of a check, or null: none is stored, it cannot be read, or it has another
 * shape. Storage answers a missing object and a failed read alike, so the page cannot tell them apart.
 */
export async function storedExternalLinks(
  evidence: Pick<EvidenceStore, 'get'>,
  owner: EvidenceOwner,
): Promise<ExternalLinksCheck | null> {
  try {
    const stored = gunzipJson(await evidence.get(evidencePath(owner, 'external-links')));
    return ExternalLinksCheckSchema.safeParse(stored).data ?? null;
  } catch {
    return null;
  }
}
