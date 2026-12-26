import type { Check } from '@crawlmouse/types/v2';
import { SCREEN_SIGNALS } from '../screen-signals';
import { capitalise, numberWord, plural } from '../../words';

/**
 * The signals that count towards the AI readability grade, and how many of them are present, as the
 * headline, its pill and the one-sentence intro say them (CTO note 095): read from the check, so a
 * change to which signals count changes the words.
 */
export function countingWords(check: Check): {
  title: string;
  pill: string;
  /** The signals that count, and how many of them are present (both 0 when none counts). */
  count: { present: number; of: number };
  body: string;
} {
  const counting = SCREEN_SIGNALS.filter((k) =>
    check.signals.some((s) => s.signal === k && s.counts_toward_grade),
  );
  const n = counting.length;
  const rest = SCREEN_SIGNALS.length - n;
  if (!n) {
    return {
      title: 'No signal counts towards AI readability yet.',
      pill: 'none count yet',
      count: { present: 0, of: 0 },
      body: `None of the ${numberWord(SCREEN_SIGNALS.length)} signals counts towards AI readability yet; all are watched.`,
    };
  }
  // The weight in the text face, not as a tile figure (CTO note 095).
  const max = check.ai_readability?.components.signals.max;
  const worth =
    max === undefined ? '' : ` and ${plural(n, 'is', 'are')} worth ${max} of its points`;
  const present = counting.filter((k) =>
    check.signals.some((s) => s.signal === k && s.state === 'detected'),
  ).length;
  const untested = counting.some((k) =>
    check.signals.some((s) => s.signal === k && s.state === 'indeterminate'),
  );
  const title =
    present === n
      ? n === 1
        ? 'The one signal that counts is present.'
        : n === 2
          ? 'Both signals that count are present.'
          : `All ${numberWord(n)} signals that count are present.`
      : n === 1
        ? `The one signal that counts ${untested ? 'was not tested' : 'is missing'}.`
        : `${capitalise(numberWord(present))} of the ${numberWord(n)} signals that count ${plural(present, 'is', 'are')} present.`;
  return {
    title,
    pill: `${present} of ${n} that count`,
    count: { present, of: n },
    body: `${capitalise(numberWord(n))} ${plural(n, 'signal counts', 'signals count')} towards AI readability${worth}; the other ${numberWord(rest)} ${plural(rest, 'is', 'are')} watched and ${plural(rest, 'changes', 'change')} nothing yet.`,
  };
}
