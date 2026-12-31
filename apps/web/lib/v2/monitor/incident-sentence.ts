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
  | {
      condition: 'block';
      crawler: string;
      /** `crawler` stands for more than one, as "Bingbot and 5 more" does, so its verb is plural. */
      several?: boolean;
    }
  /** `page` is the page's path, such as "/products". */
  | { condition: 'text_loss'; page: string };

/** Bounds, in code points, on the outside strings a sentence carries. */
export const SENTENCE_BOUNDS = { host: 253, crawler: 60, page: 120 } as const;

const isAre = (what: { several?: boolean }) => (what.several ? 'are' : 'is');

/** Its end alone, as a clause: "ChatGPT search is allowed again", "The page /products has its text back". */
export const endedClause = (what: IncidentWhat): string =>
  what.condition === 'block'
    ? `${oneLine(what.crawler, SENTENCE_BOUNDS.crawler)} ${isAre(what)} allowed again`
    : `The page ${oneLine(what.page, SENTENCE_BOUNDS.page)} has its text back`;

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
  if (lasted !== null) return `${endedClause(what)} on ${on}, after ${lasted}`;
  return what.condition === 'block'
    ? `${oneLine(what.crawler, SENTENCE_BOUNDS.crawler)} ${isAre(what)} blocked on ${on}`
    : `The page ${oneLine(what.page, SENTENCE_BOUNDS.page)} lost most of its text on ${on}`;
}

/** What an ended incident's change came to: the state now, and the change in the past tense. */
export interface RecoveredChange {
  /** Null when the change does not say what blocked the crawler, so no state now is claimed. */
  recovered: string | null;
  was: string;
}

/** Crawler tokens as a change lists them: "A", "A and B", "A, B and C", "A, B, C, D, E and 2 more". */
const TOKEN = '[A-Za-z0-9][A-Za-z0-9._-]*';
const TOKENS = `(${TOKEN}(?:, ${TOKEN})*(?: and (?:\\d+ more|${TOKEN}))?)`;
const ROBOTS_BLOCKS = [
  new RegExp(`^robots\\.txt now blocks ${TOKENS}$`),
  new RegExp(`^${TOKENS} (?:is|are) blocked by robots\\.txt$`),
];
const SITE_BLOCKS = new RegExp(`^${TOKENS} (?:is|are) blocked or refused by the site$`);

/**
 * The two sentences a recovery shows for `whatChanged`, the change the incident opened with. A block's
 * are read from that change, so they name its crawler tokens and what blocked them; one in other words
 * gets the past tense alone. A text loss's name the incident's page.
 */
export function recoveredChange(what: IncidentWhat, whatChanged: string): RecoveredChange {
  if (what.condition === 'text_loss') {
    const page = oneLine(what.page, SENTENCE_BOUNDS.page);
    return {
      recovered: endedClause(what),
      was: `The page ${page} lost most of its text`,
    };
  }
  const change = whatChanged.trim();
  for (const pattern of ROBOTS_BLOCKS) {
    const who = pattern.exec(change)?.[1];
    if (who)
      return { recovered: `robots.txt allows ${who} again`, was: `robots.txt blocked ${who}` };
  }
  const who = SITE_BLOCKS.exec(change)?.[1];
  if (who) {
    return { recovered: `The site allows ${who} again`, was: `The site blocked or refused ${who}` };
  }
  const crawler = oneLine(what.crawler, SENTENCE_BOUNDS.crawler);
  return { recovered: null, was: `${crawler} was blocked or refused` };
}
