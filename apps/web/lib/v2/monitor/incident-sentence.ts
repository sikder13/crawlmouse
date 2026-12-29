/**
 * An incident in one sentence (S-660): the heading and subject of its messages, and what the incident
 * page can show, built here so they read the same. Pure.
 *
 * The host, the crawler's name and the page's path can come from outside our code, so each is made one
 * line and bounded. The sentence is plain text: whatever draws it as HTML escapes it.
 */
import { oneLine } from '../mail/escape';

/** What happened: a crawler is blocked or refused, or a page lost most of its text. */
export type IncidentWhat =
  /** `crawler` is the name a reader knows it by, such as "ChatGPT search" for OAI-SearchBot. */
  | { condition: 'block'; crawler: string }
  /** `page` is the page's path, such as "/products". */
  | { condition: 'text_loss'; page: string };

/** Bounds, in code points, on the outside strings a sentence carries. */
export const SENTENCE_BOUNDS = { host: 253, crawler: 60, page: 120 } as const;

/**
 * "ChatGPT search is blocked on example-outfitter.com"; with `lasted` (`lastedText`), the sentence for
 * its end: "ChatGPT search is allowed again on example-outfitter.com, after 3 h 12 min".
 */
export function incidentSentence(
  what: IncidentWhat,
  host: string,
  lasted: string | null = null,
): string {
  const on = oneLine(host, SENTENCE_BOUNDS.host);
  if (what.condition === 'block') {
    const crawler = oneLine(what.crawler, SENTENCE_BOUNDS.crawler);
    return lasted === null
      ? `${crawler} is blocked on ${on}`
      : `${crawler} is allowed again on ${on}, after ${lasted}`;
  }
  const page = oneLine(what.page, SENTENCE_BOUNDS.page);
  return lasted === null
    ? `The page ${page} lost most of its text on ${on}`
    : `The page ${page} has its text back on ${on}, after ${lasted}`;
}
