/**
 * S-12: the first screen's decision block. It answers one question: what is the most important
 * confirmed thing, and how much did we check? In order of visibility: the verdict sentence with
 * its confidence label, the coverage line (pages tested of pages found), what a tiny sample means
 * in plain words, and the AI crawlers' access strip. The top finding's evidence snippet is read
 * from its packet by `evidenceOf`.
 *
 * Every count and name is read from the check (§10): the strip iterates the check's AI crawlers,
 * so a crawler the check did not test is not named.
 */
import { MIN_GRADEABLE_PAGES } from '@crawlmouse/types';
import type { Check, Confidence, Fix } from '@crawlmouse/types/v2';
import { TICKET_COPY } from '../copy/ticket';
import { isAi, isAllowed, isBlocked, isChallenged } from '../sentences';
import { count, numberWord, plural } from '../words';
import { NOTHING_MATERIAL } from './fix-triage';
import type { CoverageView, PillState, ResultView } from './result';

/** How an AI crawler fared, in the strip's words. */
export type AccessWord = 'allowed' | 'blocked' | 'challenged' | 'not measured';

export interface AccessCell {
  ua: string;
  /** An `AccessWord`; for an audit the site refused, what was tested (refused.ts `testedOf`). */
  word: string;
  /** The pill's state: colour plus shape (rule 7). */
  pill: PillState;
}

export interface DecisionView {
  /** The answer in one sentence: the top finding, or that nothing material is wrong. */
  verdict: string;
  /**
   * "Confidence: confirmed", "Confidence: likely" or "Confidence: inconclusive"; null for an audit the
   * site refused, which gives no verdict to be confident of (S-610).
   */
  confidence: string | null;
  /** The pages tested as the crawlers, of the pages found, drawn as the coverage line. */
  coverage: CoverageView;
  /**
   * "Read 6 of 2,473 pages", which an audit the site refused says in place of the coverage line: its
   * crawler tests may have been skipped while pages were read (S-610). Null for any other audit.
   */
  read: string | null;
  /** What a sample under MIN_GRADEABLE_PAGES pages means, in plain words; null for a larger one. */
  smallSample: string | null;
  /** Each AI crawler the check tested, in the check's order. */
  access: AccessCell[];
}

/** The top finding's evidence: the command that prints it and what it printed at this check. */
export interface EvidenceView {
  /** Null when the evidence is the finding's own description rather than a command's output. */
  command: string | null;
  output: string;
}

const ACCESS_PILL: Record<AccessWord, PillState> = {
  allowed: 'ok',
  blocked: 'bad',
  challenged: 'warn',
  'not measured': 'unverified',
};

function accessWord(verdict: Check['crawlers'][number]['verdict']): AccessWord {
  if (isAllowed(verdict)) return 'allowed';
  if (isBlocked(verdict)) return 'blocked';
  if (isChallenged(verdict)) return 'challenged';
  return 'not measured';
}

/** The strip: one cell per AI crawler the check holds. */
export function accessStrip(check: Pick<Check, 'crawlers'>): AccessCell[] {
  return check.crawlers.filter(isAi).map((c) => {
    const word = accessWord(c.verdict);
    return { ua: c.ua, word, pill: ACCESS_PILL[word] };
  });
}

const RANK: Record<Confidence, number> = { confirmed: 0, likely: 1, inconclusive: 2 };

/**
 * The confidence the verdict rests on. With a top finding, the finding's own. Without one, the
 * weakest of the measured AI crawlers' confidences, since "nothing material is wrong" rests on
 * them; with none measured, inconclusive.
 */
export function verdictConfidence(
  check: Pick<Check, 'crawlers'>,
  top: Pick<Fix, 'confidence'> | null,
): Confidence {
  if (top) return top.confidence;
  const measured = check.crawlers.filter(isAi).filter((c) => c.verdict !== 'not_measured');
  if (!measured.length) return 'inconclusive';
  return measured.map((c) => c.confidence).sort((a, b) => RANK[b] - RANK[a])[0]!;
}

/**
 * A sample under MIN_GRADEABLE_PAGES (the floor below which a site has too little to grade),
 * explained in plain words from its own counts; null for a larger sample.
 */
export function smallSampleWords({ tested, total }: CoverageView): string | null {
  if (tested >= MIN_GRADEABLE_PAGES) return null;
  if (tested === 0) {
    return 'We could not test any page as the AI crawlers, so this result says nothing yet about how they read the site.';
  }
  const pages = `${numberWord(tested)} ${plural(tested, 'page', 'pages')}`;
  const scope =
    tested === total
      ? tested === 1
        ? 'the only page we found'
        : 'every page we found'
      : `of the ${count(total)} we found`;
  return `We tested ${pages}, ${scope}. A sample this small is a first look: one unusual page can change the result, so read it as a pointer, not a measure of the whole site.`;
}

/** The verdict sentence for the first card the result leads with. */
export function verdictOf(first: ResultView['first']): string {
  if (first.kind === 'fix') {
    return first.confirm
      ? `The most important finding to confirm: ${first.title}`
      : `The most important confirmed finding: ${first.title}`;
  }
  if (first.kind === 'all-clear') return `${NOTHING_MATERIAL}.`;
  return first.title;
}

/** The top finding's evidence snippet, from its packet's readable check, else its description. */
export function evidenceOf(f: Pick<Fix, 'packet' | 'detail'>): EvidenceView | null {
  const see = f.packet?.verify.see ?? null;
  if (see) return { command: see.command, output: see.today };
  return f.detail ? { command: null, output: f.detail } : null;
}

export function decisionOf(
  check: Pick<Check, 'crawlers'>,
  first: ResultView['first'],
  top: Pick<Fix, 'confidence'> | null,
  coverage: CoverageView,
): DecisionView {
  return {
    verdict: verdictOf(first),
    confidence: TICKET_COPY.confidence(verdictConfidence(check, top)),
    coverage,
    read: null,
    smallSample: smallSampleWords(coverage),
    access: accessStrip(check),
  };
}
