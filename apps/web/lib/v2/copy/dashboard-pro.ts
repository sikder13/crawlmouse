/**
 * The Pro dashboard's words, as d1/research/v2-dashboard-pro.html (owner-approved, 8 Dec) prints
 * them. Kept apart from the Free dashboard's copy (copy/dashboard.ts), which D1 owns.
 */
import { count } from '../words';

const WEEKDAYS = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const WEEKDAYS_PLURAL = [
  '',
  'Mondays',
  'Tuesdays',
  'Wednesdays',
  'Thursdays',
  'Fridays',
  'Saturdays',
  'Sundays',
];

export const PRO_DASHBOARD_COPY = {
  plan: {
    sites: 'Sites',
    seats: 'Seats',
    rechecks: 'Re-checks',
    renders: 'Full renders',
    of: (used: number, limit: number) => `${used} of ${limit}`,
    stagingFree: 'A staging site takes no slot',
    allInUse: 'All in use',
    invitedCounts: 'An invited seat counts',
    recheckRate: (n: number) => `${n} a site a day`,
    recheckNote: 'Yours to ask for, on any site',
    rendersRate: (n: number) => `${n} a month`,
  },
  sites: {
    /** `time` names its zone: "06:52 EST". */
    weekly: (isoWeekday: number, time: string) =>
      `Weekly, ${WEEKDAYS_PLURAL[isoWeekday]} around ${time}`,
    monthly: (isoWeekday: number, time: string) =>
      `Monthly, first ${WEEKDAYS[isoWeekday]} around ${time}`,
    onDeploy: 'On each deploy · staging',
    paused: 'Paused · history kept',
    notScheduled: 'Not scheduled',
    nextDeploy: 'At the next deploy',
    checkedNext: (checked: string, next: string) => `Checked ${checked} · next ${next}`,
    nextChecks: (next: string) => `Next checks ${next}`,
    noChange: 'No change',
    blocked: (ua: string) => `${ua} blocked`,
    proven: (fix: string) => `${fix} proven`,
    /** A site row's menu, its column's header, and the actions in it. */
    actionsLabel: 'Actions',
    actions: {
      audit: 'Open latest audit',
      map: 'Link map',
      fixes: 'Fixes',
      report: 'Report',
      runCheck: 'Run check',
      monitoring: 'Monitoring',
    },
  },
  changes: {
    title: 'Changes this week',
    largest: (shown: number, all: number) => `The ${shown} largest · all ${all} in Changes`,
    largestFirst: 'Largest effect first',
    pages: (n: number) => `${count(n)} ${n === 1 ? 'page' : 'pages'}`,
    allPages: (n: number) => `all ${count(n)} pages`,
    move: (grade: string, from: number, to: number) => `${grade} ${from} → ${to}`,
    letterMove: (grade: string, fl: string, from: number, tl: string, to: number) =>
      `${grade} ${fl} ${from} → ${tl} ${to}`,
    found: (at: string) => `found ${at}`,
    proven: (at: string) => `proven ${at}`,
    noGradeMoved: 'No grade moved',
    notScored: 'Not scored',
    notScoredTraining: (ua: string) => `Not scored: ${ua} trains models; it does not answer people`,
    sameRule: (where: string) => `same ${where} rule`,
    openFix: (fix: string) => `Open ${fix}`,
    openProof: 'Open the proof',
    openChange: 'Open the change',
    onHost: (summary: string, host: string) => `${summary} on ${host}`,
  },
  gettingStarted: {
    title: 'Getting started',
    done: (n: number) => `${n} of 4 done`,
    addSite: 'Add a site',
    addSiteLine: 'Its first check starts at once and takes a few minutes',
    added: (host: string, day: string) => `Done · ${host}, added ${day}`,
    readResult: 'Read the first result',
    readLater: 'Ready a few minutes after you add a site',
    readSoon: 'Ready in a few minutes; we email you',
    readDone: (fixes: number) =>
      `Done · Two grades and ${fixes} ${fixes === 1 ? 'fix' : 'fixes'}, the largest effect first`,
    openFix: 'Open the first fix',
    openFixLine: 'The fix with the largest effect, with its steps',
    rankedFirst: (fix: string, title: string) => `${fix}, ranked first: ${title}`,
    alerts: 'Choose your alerts',
    alertsLine: 'Email is on. Add Slack, or choose which changes alert you',
    goAlerts: 'Go to Alerts',
  },
  addSite: {
    title: 'Add a site',
    meta: 'Its first check starts at once and takes a few minutes',
    label: 'The site’s address',
    placeholder: 'example.com',
    hint: 'The home page is enough. We find the rest.',
    submit: 'Add a site',
  },
  verdict: {
    allowed: 'Allowed',
    blocked: 'Blocked',
    challenged: 'Challenged',
    unknown: 'Not tested',
  },
  headline: {
    weekly: 'weekly check',
    recheck: 're-check',
    arrow: (a: string, b: string) => `${a} → ${b}`,
    ruleBlocks: (where: string, pages: number | null) =>
      pages === null
        ? `A new ${where} rule blocks it on every page.`
        : `A new ${where} rule blocks it on ${count(pages)} ${pages === 1 ? 'page' : 'pages'}.`,
    fell: (grade: string, from: number, to: number) => `${grade} fell from ${from} to ${to}.`,
    takes: (rule: boolean, minutes: number) =>
      `${rule ? 'Removing the rule' : 'The fix'} takes about ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`,
    addedTo: (where: string, at: string, lines: readonly string[]) =>
      `Added to ${where} ${at}: ${lines.join(' · ')}`,
    sameRule: 'Same rule.',
    notScored: 'Not scored: it trains models and does not answer people',
    proven: (summary: string) => `Fixed, and proven: ${summary}.`,
    markedOn: (fix: string, day: string) => `You marked ${fix} done on ${day}.`,
    rose: (grade: string, from: string, to: string) => `${grade} rose from ${from} to ${to}.`,
    beforeAfter: 'Before and after',
    waiting: (fix: string, queued: boolean) =>
      `${fix} is marked done. The re-check is ${queued ? 'waiting its turn' : 'running'}.`,
    rereadNoJs: (n: number, queued: boolean) =>
      `We ${queued ? 'will re-read' : 'are re-reading'} the ${count(n)} ${n === 1 ? 'page' : 'pages'} of this template without JavaScript, to see whether the text is there now.`,
    reread: (n: number, queued: boolean) =>
      `We ${queued ? 'will re-check' : 'are re-checking'} the ${count(n)} ${n === 1 ? 'page' : 'pages'} it names, to see whether it worked.`,
    resultBy: 'The result shows here and comes by email.',
    youMarked: 'You marked it done',
    recheckOf: (n: number) => `Re-check of ${count(n)} ${n === 1 ? 'page' : 'pages'}`,
    nowWord: 'now',
    nextWord: 'next',
    provenOrOpen: 'Fixed, and proven — or still open',
    invited: (email: string) => `You invited ${email}. They have not joined yet.`,
    inviteLink: (days: number, until: string) =>
      `The invitation link works for ${days} days, until ${until}. If it runs out, send a new one.`,
    goSeats: 'Go to Seats',
    seatsOf: (used: number, limit: number) => `Seats · ${used} of ${limit}`,
    invitedWord: 'Invited',
    joined: (day: string) => `Joined ${day}`,
    sent: (at: string) => `Sent ${at}`,
    allSlots: (n: number, limit: number, plan: string) =>
      `You are watching ${n} of ${limit} sites, all ${plan} includes.`,
    lastAdded: (host: string, time: string) =>
      `You added ${host} at ${time}, so every slot is in use. To add another, remove one from its page.`,
    yourSlots: (n: number) => `Your ${n} slots`,
    addedAt: (time: string, firstRunning: boolean) =>
      firstRunning ? `Added ${time} · first check running` : `Added ${time}`,
    noSlot: 'no slot',
    stagingNote: 'A staging site, checked on each deploy',
    readOf: (read: number, found: number, host: string) =>
      `We could read ${count(read)} of the ${count(found)} pages on ${host}.`,
    edgeStopped: 'Its edge challenges automated requests, so the check stopped early.',
    siteStopped: 'The site stopped answering, so the check stopped early.',
    ranOut: 'The check ran out of time before it read every page.',
    gradedFrom: (grade: string, value: string, n: number) =>
      `${grade} ${value} is from the ${count(n)} ${n === 1 ? 'page' : 'pages'} we could grade.`,
    whatWeRead: 'What we read',
    pagesFound: 'Pages found',
    pagesRead: 'Pages read',
    pagesGraded: 'Pages graded',
    gradedNote: 'Pages that answered with a normal page',
    firstRunning: (host: string) => `The first check of ${host} is running.`,
    runningLead:
      'It reads the site’s pages, then tests the search and AI crawlers. You can leave this page. We email you when it is done.',
    watch: 'Watch the check',
    whereItIs: 'Where it is',
    siteAdded: 'Site added',
    readingPages: 'Reading pages',
    testingCrawlers: 'Testing the crawlers',
    grading: 'Grading',
    waitsTurn: (host: string) => `Your re-check of ${host} is waiting its turn.`,
    atLimit: (n: number) =>
      `You have asked for ${n} re-checks of this site in the last 24 hours, the most your plan allows.`,
    startsOn: (at: string) => `It starts on its own on ${at}. You do not need to ask again.`,
    /** A check nobody asked for, the scheduled one among them; `kind` is "weekly check". */
    postponed: (kind: string, host: string) => `The ${kind} of ${host} is postponed.`,
    runsOn: (at: string) => `It runs on its own on ${at}. You do not need to do anything.`,
    nextScheduled: 'Next scheduled check',
    openSite: 'Open the site',
    rechecksOfSite: 'Re-checks of this site',
    last24h: 'In the last 24 hours',
    nOfLimit: (n: number, limit: number) => `${n} of ${limit}`,
    planAllows: (plan: string, limit: number) => `${plan} allows ${limit} a site a day`,
    thisOne: 'This one',
    queued: 'Queued',
    askedAt: (time: string) => `Asked for at ${time}; it runs without another click`,
    scheduledCheck: 'Scheduled check',
    notAffected: 'Not affected',
    asUsual: (at: string) => `${at} as usual`,
    noAiLetter: (host: string) => `No AI readability letter for ${host} this time.`,
    seoIs: (grade: string, value: string) => `${grade} is ${value}.`,
    scoredCrawlers: (n: number) => `AI crawlers we score · ${n}`,
    allowedWord: 'is allowed',
    firstSite: 'Add your first site.',
    firstSiteLead:
      'We check it straight away, then every week, and email you when something changes.',
    trialRuns: (day: string) => `Your trial runs until ${day}. No card.`,
    includesTrial: 'What your trial includes',
    includesPlan: 'What your plan includes',
    nSites: (n: number) => `${n} ${n === 1 ? 'site' : 'sites'}`,
    weeklyWord: 'weekly',
    sitesNote: 'Each checked every week, and whenever you ask',
    everyFix: 'Every fix',
    withSteps: 'with its steps',
    stepsNote: 'Copy them, or email them to a developer',
    proof: 'Proof',
    perFix: 'per fix',
    proofNote: 'A re-check shows each fix worked',
    seatsAndCompetitors: (seats: number, competitors: number) =>
      `${seats} ${seats === 1 ? 'seat' : 'seats'} · ${competitors} ${competitors === 1 ? 'competitor' : 'competitors'} a site`,
    slack: 'Slack alerts',
    firstDone: (grades: readonly string[]) =>
      grades.length ? `First check done. ${grades.join(', ')}.` : 'First check done.',
    found: (n: number) => `We found ${n} ${n === 1 ? 'fix' : 'fixes'}.`,
    rankedFirst: (title: string, minutes: number | null) =>
      `The engine ranks this one first: ${title}${minutes !== null ? `, about ${minutes} minutes` : ''}.`,
    fixesFound: 'Fixes found',
    fixesNote: 'Every one opens with its steps on Pro',
    nextCheck: 'Next check',
    regressed: (host: string) => `A fix you marked done has regressed on ${host}.`,
    fellBack: (grade: string, from: string, to: string) =>
      `${grade} fell from ${from} back to ${to}.`,
    provenOn: (day: string) => `Proven · ${day}`,
    markedDoneOn: (day: string) => `Marked done · ${day}`,
    nowOn: (day: string) => `Now · ${day}`,
    fixed: 'Fixed',
    openAgain: 'Open again',
    pagesAffected: (n: number) => `${count(n)} ${n === 1 ? 'page' : 'pages'} affected`,
    before: (day: string) => `Before · ${day}`,
    after: (day: string) => `After · ${day}`,
    quiet: (sites: number) =>
      `Nothing new on your ${sites} ${sites === 1 ? 'site' : 'sites'} this week.`,
    noChangeFound: (weekday: string) => `${weekday}’s checks found no change.`,
    topFix: (fix: string, host: string, title: string) =>
      `Your top open fix is still ${fix} on ${host}: ${title}.`,
    bySite: 'This week, by site',
    trialDay: (day: number, of: number) => `Pro trial, day ${day} of ${of}`,
    trialEnds: (day: string) => `Your Pro trial ends on ${day}.`,
    trialLead: (sites: number) =>
      `Keep Pro to keep weekly checks on all ${sites} ${sites === 1 ? 'site' : 'sites'}. If you do nothing, this account goes back to Free that day. Nothing you can see is deleted.`,
    keepMonthly: (price: string) => `Keep Pro, ${price} a month`,
    keepYearly: (price: string) => `Keep Pro, ${price} a year`,
    onFree: 'What changes on Free',
    freeRows: (sites: number) => [
      { label: 'Checks', value: 'weekly → monthly', note: 'Free checks your first site only' },
      {
        label: 'Sites checked',
        value: `${sites} → 1`,
        note: sites > 1 ? `The other ${sites - 1} are paused, with their history kept` : null,
      },
      { label: 'Fixes you can open', value: 'all → 3', note: 'The three with the largest effect' },
      { label: 'Seats · competitors · Slack', value: 'off', note: null },
    ],
    payFailed: (price: string) => `Your payment of ${price} did not go through.`,
    payLead: (plan: string, until: string) =>
      `${plan} stays on for 7 days, until ${until}. Update the card before then to keep it.`,
    manageBilling: 'Manage billing',
    ifNotUpdated: 'If the card is not updated',
    payRows: (plan: string, until: string, sites: number) => [
      {
        label: `Until ${until}`,
        value: `${plan} as now`,
        note: `Weekly checks on all ${sites} sites`,
      },
      {
        label: `From ${until}`,
        value: 'Free',
        note: `${sites - 1} ${sites - 1 === 1 ? 'site' : 'sites'} paused, nothing deleted`,
      },
      { label: 'Receipts and cards', value: 'Stripe', note: 'Manage billing opens Stripe’s page' },
    ],
  },
} as const;
