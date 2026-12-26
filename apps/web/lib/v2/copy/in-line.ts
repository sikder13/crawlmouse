/**
 * What a queued large audit's place in line is called (issue #588, the owner's approved wording), on
 * the dashboard's row and top message and on the site page. `place` is `placeInLine`'s
 * (pipeline/big-line.ts): 1 is the next to start, and is said in words, never as a number.
 */
import { BIG_AUDITS_AT_ONCE } from '../pipeline/big-audits';
import { count, numberWord } from '../words';

const NEXT = { title: 'Next in line.', lead: 'It starts as soon as a running audit finishes.' };
const NEXT_LINE = `${NEXT.title} ${NEXT.lead}`;

export const IN_LINE_COPY = {
  /** The dashboard's site row. */
  row: (place: number) => (place === 1 ? NEXT_LINE : `In line, number ${count(place)}`),
  /** The dashboard's top message, in the two parts its card sets apart. */
  message: (host: string, recheck: boolean, place: number) =>
    place === 1
      ? NEXT
      : {
          title: `Your ${recheck ? 're-check' : 'check'} of ${host} is number ${count(place)} in line.`,
          lead: 'It starts by itself when a place opens.',
        },
  /** The site page. */
  site: (place: number) =>
    place === 1
      ? NEXT_LINE
      : `In line, number ${count(place)}. At most ${numberWord(BIG_AUDITS_AT_ONCE)} large audits run at once. This one starts by itself when its turn comes, and large audits usually take 20 to 60 minutes each.`,
};
