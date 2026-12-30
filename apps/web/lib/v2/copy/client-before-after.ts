/**
 * The words of a client's before-and-after page (issue #541). Every number, date and name is a
 * parameter, filled by the view from the two checks (OPERATING-RULES §10).
 */
import { EDGE_SENTENCE } from '../sentences';
import { count, plural } from '../words';

/**
 * A check's AI readability note. A reason that opens with the site's edge is said as a reason, in the
 * same sentence; any other line, or what an estimate rests on, follows the name after a colon.
 */
const aiNote = (on: string | null, named: string, line: string) =>
  line.startsWith(EDGE_SENTENCE)
    ? `${on ? `${on}, ` : ''}AI readability was withheld because the${line.slice('The'.length)}`
    : `${named}: ${line}`;

const JOB_NAMES = { crawl: 'crawl', crawler_tests: 'crawler tests' } as const;

export const BEFORE_AFTER_COPY = {
  /** The link to the page, on the client's own page. */
  link: 'Before and after',
  title: (name: string) => `${name}, before and after`,
  back: 'Client page',
  checks: (n: number) => `${count(n)} ${plural(n, 'check', 'checks')} with a result`,
  /** One of the client's checks has not ended. */
  inFlight: {
    queued: 'another check is waiting its turn',
    running: 'another check is running',
    deferred: 'another check is waiting to run',
  },

  measures: {
    title: 'What the checks measured',
    /** The one check's date stands here, and nowhere else on the card. */
    titleOne: (when: string) => `What the one check measured · ${when}`,
    label: 'Measurements, before and after',
    columns: { measure: 'Measure', change: 'Change' },
    before: (when: string) => `Before, ${when}`,
    after: (when: string) => `After, ${when}`,
    only: 'Result',
    seo: 'Technical SEO',
    ai: 'AI readability',
    findings: 'Open findings',
    pages: 'Pages read',
    withheld: 'withheld',
    notGraded: 'not graded',
    notRecorded: 'not recorded',
    notCompared: 'not compared',
    noChange: 'no change',
    fixed: (n: number) => `${count(n)} fixed`,
    foundSince: (n: number) => `${count(n)} first found since`,
  },
  notes: {
    grading:
      'The two checks were graded under different versions of the grading, so their scores are not compared.',
    unfinished: (when: string, jobs: readonly (keyof typeof JOB_NAMES)[]) =>
      `The check of ${when} did not finish its ${jobs.map((j) => JOB_NAMES[j]).join(' or its ')}, so a grade that reads it is not compared.`,
    /** `unfinished`, where it is the same of the two checks. */
    unfinishedBoth: (jobs: readonly (keyof typeof JOB_NAMES)[]) =>
      `On both checks, the ${jobs.map((j) => JOB_NAMES[j]).join(' and the ')} did not finish, so a grade that reads ${jobs.length > 1 ? 'either' : 'it'} is not compared.`,
    /** Why a check's AI readability is withheld, or what its estimate rests on. */
    ai: (when: string, line: string) => aiNote(`On ${when}`, `AI readability, ${when}`, line),
    /** `ai`, where the client has one check: the card's heading gives its date. */
    aiOne: (line: string) => aiNote(null, 'AI readability', line),
    /** `ai`, where the line is the same of the two checks. */
    aiBoth: (line: string) => aiNote('On both checks', 'On both checks, AI readability', line),
    estimate:
      'AI readability is compared only between two measured grades, and at least one of these was worked out from part of the site.',
    pages:
      'The two checks read different numbers of pages, so a finding first found since may have been on the site before.',
  },

  fixed: {
    title: (n: number) => `Fixed, and verified by a check · ${count(n)}`,
    label: 'Fixed findings',
    columns: { fix: 'Fix', found: 'First found', verified: 'Verified', proof: 'Proof' },
    proof: 'Proof',
    proofOf: (n: number) => `for fix ${n}`,
    empty: 'No check has verified a fix on this site since the first one.',
  },
  open: {
    title: (n: number) => `Still open at the latest check · ${count(n)}`,
    titleOne: (n: number) => `Open at this check · ${count(n)}`,
    label: 'Open findings',
    columns: { fix: 'Fix', found: 'First found', status: 'Status' },
    empty: 'This check left no finding open.',
    /** Under the list, when it fills more than one page. */
    shown: (from: number, to: number, total: number) =>
      `${count(from)}–${count(to)} shown, of ${count(total)}`,
    more: (n: number) => `Next ${n}`,
    previous: (n: number) => `Previous ${n}`,
    first: 'First page',
    last: 'Last page',
    /** Read after each of those links by a screen reader. */
    pagesOf: 'open findings',
    /** The way straight to a page: "Page [2] of 3", and its button. */
    jump: {
      page: 'Page',
      of: (pages: number) => `of ${count(pages)}`,
      label: 'Go to page',
      go: 'Go',
    },
    /** Over the list, when the findings fill more than one page. */
    filter: {
      label: 'Filter the open findings',
      name: 'Status',
      all: (n: number) => `all · ${count(n)}`,
      state: (label: string, n: number) => `${label} · ${count(n)}`,
      empty: 'No open finding has this status.',
    },
    status: {
      open: 'open',
      reopened: 'open again',
      marked_done: 'marked done, not verified',
      unable_to_verify: 'could not verify',
      verified_resolved: 'verified',
    },
  },
  fixName: (n: number, title: string) => `Fix ${n} · ${title}`,

  one: {
    title: 'There is nothing to compare yet',
    body: 'This client has one check with a result. The comparison appears here when a second check has a result.',
    run: 'Run a check now',
  },
};
