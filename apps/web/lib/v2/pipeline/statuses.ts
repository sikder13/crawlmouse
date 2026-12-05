/**
 * The statuses a check's crawled pages answered with: counted per crawl batch when the batch is read
 * (`statusesOf`, kept on the row's summary by steps/batches.ts), and summed when the check failed
 * with none of them 2xx (`refusalsOf`, read by load-for.ts), so its page can say what the site
 * answered (ebay, staging check fe4ab547: 500 pages, all 403).
 */
import { z } from 'zod';

/** Pages by the status they answered, keyed by the status: `{ "403": 500 }`. */
export const StatusesSchema = z.record(z.string().regex(/^[1-5]\d\d$/), z.int().min(1));
export type Statuses = z.infer<typeof StatusesSchema>;

export interface Refusal {
  status: number;
  pages: number;
}

/** A crawl batch's fetched pages by the status they answered; a page with no response is not one. */
export function statusesOf(
  pages: readonly { outcome: string; status_code: number | null }[],
): Statuses {
  const out: Record<string, number> = {};
  for (const p of pages) {
    if (p.outcome !== 'fetched' || p.status_code === null) continue;
    const key = String(p.status_code);
    out[key] = (out[key] ?? 0) + 1;
  }
  return out;
}

/**
 * What a check's crawled pages answered, by status, most pages first, when none answered 2xx: summed
 * over its crawl batches' rows. Empty when a 2xx is among them, when no page answered, or when a crawl
 * batch's summary has no `statuses` (read before they were kept, or not read), since that batch's
 * statuses are then unknown and "every page" cannot be said.
 */
export function refusalsOf(rows: readonly Readonly<Record<string, unknown>>[]): Refusal[] {
  const sums = new Map<number, number>();
  for (const r of rows) {
    if (r.kind !== 'crawl') continue;
    const parsed = StatusesSchema.safeParse((r.summary as { statuses?: unknown } | null)?.statuses);
    if (!parsed.success) return [];
    for (const [status, pages] of Object.entries(parsed.data)) {
      sums.set(Number(status), (sums.get(Number(status)) ?? 0) + pages);
    }
  }
  const out = [...sums].map(([status, pages]) => ({ status, pages }));
  if (out.length === 0 || out.some((r) => r.status >= 200 && r.status < 300)) return [];
  return out.sort((a, b) => b.pages - a.pages || a.status - b.status);
}
