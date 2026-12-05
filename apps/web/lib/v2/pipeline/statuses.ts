/**
 * What a check's crawled pages answered: counted per crawl batch when the batch is read (`answersOf`,
 * kept on the row's summary by steps/batches.ts), and summed when the check failed with none of them
 * 2xx (`answeredOf`, read by load-for.ts), so its page can say what the site answered (ebay, staging
 * check fe4ab547: 500 pages, all 403).
 *
 * Each answer keeps what its page's words are keyed on: the status, whether the worker read the
 * response as a challenge (a challenge can come as a 503, which is not a server error), and the host a
 * redirect to another site led to (the worker stops there, so the page's status is the 3xx).
 */
import { z } from 'zod';

/** The longest host a summary keeps (a DNS name is at most 253 characters). */
const MAX_HOST = 253;

export const AnswerSchema = z.strictObject({
  status: z.int().min(100).max(599),
  challenged: z.boolean(),
  /** The other site's host a redirect led to; null when the page did not redirect away. */
  moved_to: z.string().min(1).max(MAX_HOST).nullable(),
  pages: z.int().min(1),
});
export type Answer = z.infer<typeof AnswerSchema>;
export const AnswersSchema = z.array(AnswerSchema);

/** One crawled page as the worker sent it, as far as its answer goes. */
export interface AnsweredPage {
  outcome: string;
  status_code: number | null;
  response: string | null;
  final_url: string | null;
}

const keyOf = (a: Omit<Answer, 'pages'>) => `${a.status}|${a.challenged}|${a.moved_to ?? ''}`;

/** A redirect away's host, or null: a URL that cannot be read, or a host past `MAX_HOST`. */
function hostOf(url: string | null): string | null {
  if (url === null) return null;
  try {
    const host = new URL(url).hostname;
    return host.length > 0 && host.length <= MAX_HOST ? host : null;
  } catch {
    return null;
  }
}

/** Answers summed by status, challenge and host, most pages first, then by status and host. */
function summed(answers: Iterable<Answer>): Answer[] {
  const sums = new Map<string, Answer>();
  for (const a of answers) {
    const k = keyOf(a);
    const had = sums.get(k);
    sums.set(k, had ? { ...had, pages: had.pages + a.pages } : { ...a });
  }
  return [...sums.values()].sort(
    (a, b) =>
      b.pages - a.pages ||
      a.status - b.status ||
      Number(a.challenged) - Number(b.challenged) ||
      (a.moved_to ?? '').localeCompare(b.moved_to ?? ''),
  );
}

/** A crawl batch's fetched pages by their answer; a page with no response is not one. */
export function answersOf(pages: readonly AnsweredPage[]): Answer[] {
  return summed(
    pages.flatMap((p) =>
      p.outcome !== 'fetched' || p.status_code === null
        ? []
        : [
            {
              status: p.status_code,
              challenged: p.response === 'challenged',
              moved_to: p.response === 'redirected_away' ? hostOf(p.final_url) : null,
              pages: 1,
            },
          ],
    ),
  );
}

/**
 * What a check's crawled pages answered, summed over its crawl batches' rows, when none answered 2xx.
 * Empty when a 2xx is among them, when no page answered, or when a crawl batch's summary has no
 * `answers` (read before they were kept, or not read), since that batch's answers are then unknown and
 * "every page" cannot be said.
 */
export function answeredOf(rows: readonly Readonly<Record<string, unknown>>[]): Answer[] {
  const all: Answer[] = [];
  for (const r of rows) {
    if (r.kind !== 'crawl') continue;
    const parsed = AnswersSchema.safeParse((r.summary as { answers?: unknown } | null)?.answers);
    if (!parsed.success) return [];
    all.push(...parsed.data);
  }
  if (all.length === 0 || all.some((a) => a.status >= 200 && a.status < 300)) return [];
  return summed(all);
}
