/**
 * The Free dashboard's sentences (d1 v2-dashboard-free.html): the parts no record holds. Every
 * number, name and date is a parameter the view fills from the data (OPERATING-RULES §10).
 */
import { plural } from '../words';

const fixes = (n: number) => `${n} ${plural(n, 'fix', 'fixes')}`;

export const FREE_COPY = {
  /** Screen 1: "3 fixes are open on example-outfitter.com. Fix 1 is about 10 minutes." */
  backTitle: (open: number, host: string, first: number | null, effort: string | null) =>
    `${fixes(open)} ${open === 1 ? 'is' : 'are'} open on ${host}.` +
    (first !== null && effort ? ` Fix ${first} is ${effort}.` : ''),
  backBody: (host: string, weekday: string | null, open: number, next: string | null) =>
    `Free checks ${host} ${weekday ? `on the first ${weekday} of each month` : 'once a month'} and opens the ${fixes(open)} with the largest effect.` +
    (next ? ` The next check is ${next}.` : ''),
  /** Screen 7: "First check done. 13 fixes, 3 open on Free." */
  firstTitle: (total: number, open: number) =>
    `First check done. ${fixes(total)}, ${open} open on Free.`,
  firstBody: (
    title: string | null,
    first: number | null,
    effort: string | null,
    next: string | null,
  ) =>
    [
      first !== null && title
        ? `Start with Fix ${first}: ${title}${effort ? `, ${effort}` : ''}.`
        : null,
      next ? `The next check is ${next}.` : null,
    ]
      .filter(Boolean)
      .join(' '),
  /** A check that found nothing to fix. */
  nothingToFix: (first: boolean, host: string) =>
    `${first ? 'First check done. ' : ''}Nothing to fix on ${host}.`,
  noneFound: 'none found',
  /** Screen 3: the site's re-checks in the last 24 hours are at Free's cap. */
  rechecksTitle: (cap: number, host: string) =>
    `You have used ${cap === 2 ? 'both' : `all ${cap}`} re-checks of ${host} in the last 24 hours.`,
  rechecksBody: (next: string, proCap: number) =>
    `The next is free ${next}. Pro re-checks up to ${proCap} times a day, and checks every week on its own.`,
  rechecksFactsTitle: 'Re-checks, last 24 hours',
  fixRecheck: 'a fix re-check',
  runByYou: 'run by you',
  nextLabel: 'Next',
  /** Screen 2: the latest check, a fix re-check, proved a fix. */
  provenCrawlers: (crawlers: string, host: string) =>
    `Fixed, and proven: ${crawlers} can read ${host} again.`,
  provenFix: (n: number, host: string) => `Fixed, and proven: Fix ${n} on ${host}.`,
  provenBody: (n: number, marked: string | null, verified: string) =>
    `${marked ? `You marked Fix ${n} done at ${marked}. ` : ''}The re-check at ${verified} verified it.`,
  openTheProof: 'Open the proof',
  beforeAfter: (n: number) => `Fix ${n} · before and after`,
  beforeLabel: 'Before',
  beforeOn: (day: string) => `Before · ${day}`,
  afterOn: (day: string) => `After · ${day}`,
  rechecksPerDay: (cap: number) => `Free: ${cap} a site a day`,
  /** Screen 9: the scheduled check found a crawler blocked, some days after its cause changed. */
  blockedTitle: (ua: string, host: string, since: string) =>
    `${ua} has been blocked on ${host} since ${since}.`,
  blockedBody: (
    found: string,
    lag: number,
    where: string,
    from: string | null,
    to: string | null,
    fix: number | null,
    effort: string | null,
  ) =>
    [
      `The check of ${found} found it, ${lag} ${lag === 1 ? 'day' : 'days'} after ${where} changed.`,
      from && to ? `AI readability fell from ${from} to ${to}.` : null,
      fix !== null ? `Fix ${fix} undoes it${effort ? ` in ${effort}` : ''}.` : null,
    ]
      .filter(Boolean)
      .join(' '),
  whatChanged: 'What changed',
  changedOn: (when: string) => `changed ${when}`,
  foundLabel: 'Found',
  daysLater: (n: number) => `${n} ${n === 1 ? 'day' : 'days'} later`,
  proWeekly: 'Pro checks every week',
  /** Screen 4: a second site, paused because Free checks one. */
  pausedTitle: (host: string) => `Free checks one site, so ${host} is paused.`,
  pausedBody: (kept: string, pausedHost: string, removeNote: string) =>
    `Pro checks both again. Or remove ${kept} and add ${pausedHost} in its place. ${removeNote}.`,
  removeThisSite: 'Remove this site',
  sitesFactsTitle: 'Sites',
  siteCount: (n: number) => `${n} ${n === 1 ? 'site' : 'sites'}`,
  checkedMonthly: 'Checked monthly',
  checkedWeekly: 'Checked weekly',
  historyKept: 'Its history is kept',
  openFix: (n: number) => `Open Fix ${n}`,
  openTheFix: 'Open the fix',
  keepPro: (price: string) => `Keep Pro, ${price} a month`,
  startPro: (days: number) => `Start ${days} days of Pro`,
  /** Pro bought directly, beside the trial (#498). */
  buyPro: (price: string) => `Buy Pro, ${price} a month`,
  fixesOpen: (open: number, total: number) => `${open} of ${total} open`,
  otherWithPro: (n: number) => `The other ${n} with Pro`,
  monthlyOnFree: 'Monthly on Free',
  notScheduled: 'not scheduled',
  fixesLine: (open: number, total: number, checkDay: string) =>
    `${open} of ${total} open on Free · check of ${checkDay} · largest effect first`,
  moreWithPro: (n: number) => `And ${n} more. Their steps open with Pro.`,
  pausedLine: 'Paused · history kept',
  withPro: 'With Pro',
  proTitle: 'What Pro adds',
  /** Read after the repeated Pro action by a screen reader: where each copy sits (WCAG 2.4.4). */
  inSummary: 'in the summary',
  inProCard: 'in What Pro adds',
  proPrice: (month: string, year: string) => `${month} a month, or ${year} a year`,
  trialFree: (days: number) => `${days} days free, no card`,
  /** `on`: which of the daily watch, incident alerts and outgoing webhooks the reader's switches have. */
  proRows: (
    sites: number,
    seats: number,
    slack: boolean,
    on: { watched: boolean; incidents: boolean; webhooks: boolean },
  ) => [
    {
      key: 'checks',
      label: 'Checks',
      value: on.watched
        ? 'Watched every day, robots.txt every hour: a change is found the day it happens'
        : 'Weekly, not monthly: a change is found within a week',
    },
    { key: 'fixes', label: 'Fixes', value: 'Every one, with its steps' },
    {
      key: 'sites',
      label: 'Sites and seats',
      value: `${sites} sites, ${seats} seats${
        on.incidents
          ? `, alerts by ${on.webhooks ? 'email, Slack or webhook' : 'email or Slack'}`
          : slack
            ? ', Slack alerts'
            : ''
      }`,
    },
    { key: 'proof', label: 'Proof', value: 'A re-check shows each fix worked' },
  ],
  limitSites: 'Free checks one site, monthly',
  limitSeats: 'More seats with Pro',
  limitRechecks: 'On your one site',
  limitFixes: 'The largest effect first',
} as const;
