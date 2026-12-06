/**
 * Whether a check's pause met a crawler update (#299's follow-up, CTO note 077). A continuation that
 * meets another worker release than the earlier runs' asks for no more batches and builds what the
 * earlier release read (inngest/check.ts `redeployed`); the other release's batch row is kept, not
 * built. So a read batch row naming another release than the first is the record that it happened.
 */
import { z } from 'zod';

const SummaryRelease = z.object({ release: z.string().nullable().optional() });

/** A read batch row names another release than the first that names one, in batch order. */
export function crawlerUpdated(rows: readonly Readonly<Record<string, unknown>>[]): boolean {
  let first: string | null = null;
  const done = rows
    .filter((r) => r.status === 'done')
    .sort((a, b) => Number(a.batch) - Number(b.batch));
  for (const r of done) {
    const release = SummaryRelease.safeParse(r.summary).data?.release ?? null;
    if (release === null) continue;
    first ??= release;
    if (release !== first) return true;
  }
  return false;
}
