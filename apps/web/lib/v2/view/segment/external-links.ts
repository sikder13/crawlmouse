/**
 * The external links card of Links and pages (F-11), Pro and Agency only: the stored external links
 * check (pipeline/external-links.ts) as a table of the links that did not answer as a page does, and
 * the sentences that say how many links were found, asked and left out. The page reads the stored
 * check only for a kept audit of a paid account (app/audit/[id]/_lib/ReadyPage.tsx `externalLinks`).
 *
 * An error is said as the answer our request got, never as proof that a visitor sees one: a site may
 * refuse an automated request it would serve to a browser.
 */
import type { ExternalLinksCheck } from '../../pipeline/external-links';
import { listOf } from '../../format';
import { count, plural } from '../../words';
import { shortList, shortUrl, type ShortList } from './links-facts';

type Outcome = NonNullable<ExternalLinksCheck['links'][number]['outcome']>;

export const EXTERNAL_HEADING = 'External links';

export interface ExternalRowView {
  url: string;
  pill: { state: 'bad' | 'warn'; label: string };
  /** "/a, /b, /c and 4 more": the sample pages, then how many more pages link to it. */
  linkedFrom: string;
}

export interface ExternalLinksView {
  /** What was asked and what it answered, then what was left out and why. */
  lines: string[];
  /** The links that gave an error, no answer or a chain of redirects, most linked first. */
  rows: ShortList<ExternalRowView>;
}

/** What the card says when no result is stored; storage does not say which of the causes it is. */
export const NO_EXTERNAL_RESULT =
  'This audit has no external links result. The check starts when an audit finishes on Pro or Agency, so an audit that finished a moment ago, or before you had the plan, has none.';

/** Answers a site often gives an automated request alone. */
const MAY_REFUSE_US: ReadonlySet<number | null> = new Set([401, 403, 429]);

const NO_ANSWER: Partial<Record<NonNullable<Outcome['why']>, string>> = {
  timeout: 'No answer: timed out',
  dns: 'No answer: no DNS record',
};

/** Why links were not checked, in the order the line names them. */
const NOT_CHECKED = [
  ['not_reached', 'not reached before the check’s time ended'],
  ['refused_address', 'at an address we do not send requests to'],
  ['unexpected_answer', 'with an answer we could not read'],
] as const;

/** A row's pill; null for a link that answered as a page does, and for one not checked. */
function pillOf(o: Outcome): ExternalRowView['pill'] | null {
  switch (o.result) {
    case 'broken_4xx':
    case 'broken_5xx':
      return { state: 'bad', label: `Broken: ${o.status}` };
    case 'unreachable':
      return {
        state: 'bad',
        label: (o.why && NO_ANSWER[o.why]) ?? 'No answer: connection failed',
      };
    case 'redirect_chain':
      return {
        state: 'warn',
        label: `Redirect chain: ${count(o.redirects)} ${plural(o.redirects, 'redirect', 'redirects')}`,
      };
    default:
      return null;
  }
}

const links = (n: number) => `${count(n)} external ${plural(n, 'link', 'links')}`;

export function externalLinksView(
  check: ExternalLinksCheck | null,
  host: string,
): ExternalLinksView {
  if (check === null) return { lines: [NO_EXTERNAL_RESULT], rows: shortList([]) };

  const answered = check.links.flatMap((l) => (l.outcome ? [{ ...l, outcome: l.outcome }] : []));
  const of = (...results: Outcome['result'][]) =>
    answered.filter((l) => results.includes(l.outcome.result)).length;
  const notChecked = answered.filter((l) => l.outcome.result === 'not_checked');
  const checked = answered.length - notChecked.length;
  const waiting = check.links.length - answered.length;

  const broken = of('broken_4xx', 'broken_5xx');
  const silent = of('unreachable');
  const chains = of('redirect_chain');
  const ok = of('ok');
  const parts = [
    broken ? `${count(broken)} broken` : null,
    silent ? `${count(silent)} gave no answer` : null,
    chains
      ? `${count(chains)} ${plural(chains, 'is a', 'are')} redirect ${plural(chains, 'chain', 'chains')}`
      : null,
    ok ? `${count(ok)} ok` : null,
  ].filter((p): p is string => p !== null);

  const whys = NOT_CHECKED.flatMap(([why, words]) => {
    const n = notChecked.filter((l) => l.outcome.why === why).length;
    return n ? [`${count(n)} ${words}`] : [];
  });

  const lines = [
    check.found === 0 ? 'No external link was recorded on the pages we read.' : null,
    checked ? `${links(checked)} checked: ${listOf(parts)}.` : null,
    waiting
      ? `The check is still running: ${links(waiting)} ${plural(waiting, 'has', 'have')} no result yet. Reload the page to see more.`
      : null,
    check.found > check.links.length
      ? `Found ${links(check.found)}. An audit checks at most ${count(check.links.length)}, the ones linked from the most pages first.`
      : null,
    notChecked.length ? `${links(notChecked.length)} not checked: ${listOf(whys)}.` : null,
    check.not_kept
      ? `${count(check.not_kept)} more external ${plural(check.not_kept, 'link was', 'links were')} not recorded, because the pages hold more than we store.`
      : null,
    answered.some((l) => MAY_REFUSE_US.has(l.outcome.status))
      ? 'A site can answer our request with a 401, 403 or 429 and still open in a browser. Open the link before you change it.'
      : null,
  ].filter((l): l is string => l !== null);

  const rows = answered.flatMap((l): ExternalRowView[] => {
    const pill = pillOf(l.outcome);
    if (pill === null) return [];
    const more = l.source_pages - l.sample_pages.length;
    return [
      {
        url: l.url,
        pill,
        linkedFrom: `${l.sample_pages.map((p) => shortUrl(p, host)).join(', ')}${more > 0 ? ` and ${count(more)} more` : ''}`,
      },
    ];
  });
  return { lines, rows: shortList(rows) };
}
