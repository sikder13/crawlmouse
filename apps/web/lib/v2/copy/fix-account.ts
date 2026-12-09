/**
 * The signed-in fix page's words (d1/research/v2-fix.html). The fix's own sentences (its title, its
 * finding) come from the fix; these are the frame around them.
 */
export const FIX_ACCOUNT_COPY = {
  crumb: (host: string, n: number, found: string) => `${host} · Fix ${n} · found ${found}`,
  markDone: 'Mark done',
  goToSites: 'Go to Sites',
  openTheProof: 'Open the proof',
  runCheckNow: 'Run a check now',
  closed: 'This fix is closed, so there are no steps to follow.',
  steps: 'The steps',
  thisFix: 'This fix',
  fixNamed: (n: number, title: string) => `Fix ${n} · ${title.replace(/[.\s]+$/, '')}`,
  whereItIs: 'Where it is',
  theRecheck: 'The re-check',
  theProof: 'The proof',
  whatHappened: 'What happened',
  effect: 'Effect',
  effort: 'Effort',
  pages: 'Pages',
  confidence: 'Confidence',
  markedDone: 'Marked done',
  recheck: 'Re-check',
  rechecked: 'Re-checked',
  reopenedAt: 'Reopened',
  running: 'running',
  then: 'Then',
  closesOrReopens: 'the fix closes or reopens',
  verifiedBy: 'Verified by',
  recheckNoun: 're-check',
  checkOf: (what: string, when: string) => `the ${what} of ${when}`,
  keptNote: 'Kept',
  couldNotVerify: 'could not verify',
  nextLabel: 'Next',
  nextCheck: (cadence: string) => `the next ${cadence} check`,
  wallHeading: 'Behind the Pro wall',
  wallBody: 'The steps open with Pro: the change, what to keep, and the check to run.',

  rechecking: (host: string, n: number, about: string | null) =>
    `Re-checking ${host} for Fix ${n}.${about === null ? '' : ` ${about[0]!.toUpperCase()}${about.slice(1)}.`}`,
  recheckingBody: 'If the re-check agrees, the fix closes; if not, it stays open and says why.',

  reopened: (n: number) => `Fix ${n} is open again.`,
  reopenedBody: (marked: string, rechecked: string) =>
    `You marked it done at ${marked}; the re-check at ${rechecked} did not agree. The steps are below.`,

  proven: (what: string) => `Fixed, and proven: ${what}.`,
  provenByRecheck: (marked: string, rechecked: string) =>
    `You marked it done at ${marked}. The re-check at ${rechecked} found it fixed and closed it.`,
  provenByCheck: (marked: string, cadence: string, day: string) =>
    `You marked it done ${marked}. The ${cadence} check of ${day} found it fixed and closed it.`,

  locked: (n: number) => `Fix ${n} opens with Pro.`,
  lockedBody: (free: number, rank: string) =>
    `Free opens the ${free} fixes with the largest effect; this one is ranked ${rank}. Its name and effort are here; the steps open with Pro.`,

  noAnswer: (n: number) => `The re-check could not verify Fix ${n}.`,
  noAnswerBody: (cadence: string) =>
    `Your mark is kept. Run a check now, or the next ${cadence} check confirms the fix or reopens it.`,
} as const;
