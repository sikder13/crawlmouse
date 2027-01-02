/**
 * The site page's written sentences: the parts no record holds, every number a parameter. The lock
 * corrections for Final-Site follow.
 */
import { MIN_GRADEABLE_PAGES, type RefusalTrigger } from '@crawlmouse/types';
import type { AlertRule, Check } from '@crawlmouse/types/v2';
import type { Addition, CopyChange } from '../copy-registry';
import { DEPLOY_BUCKET_S } from '../pipeline/deploy-bucket';
import { aboutMinutes } from '../recheck';
import { RESTORE_DAYS } from './restore-window';
import { SUPPORT_EMAIL } from './support';
import { count, numberWord, plural } from '../words';
import { railChanges } from './dashboard';

/** FACTS D1: one line under every crawler table. */
export const TAGGED_UA_LINE =
  'Tested with tagged user agents from published IPs — crawlmouse.com/bot.';

const DEPLOY_BUCKET_MINUTES = DEPLOY_BUCKET_S / 60;

/**
 * The head of a fix table's first column, a row's place in rank order (F-276, CTO 081): not "No.",
 * which would label the place as a number beside the fix's name "Fix 2".
 */
export const FIX_PLACE_HEADER = 'Order';

const FLOOR = numberWord(MIN_GRADEABLE_PAGES);

/** "weekly check"; "scheduled check" where the schedule's cadence is not known. */
export const scheduledKind = (cadence: string | null): string =>
  `${cadence === 'weekly' || cadence === 'monthly' ? cadence : 'scheduled'} check`;

/**
 * Why a check gave no Technical SEO grade, by the reason stored with it, in the order they are said:
 * several can be stored together, and a site that was not read explains the ones after it
 * (`refusalCopy`'s order).
 */
const SEO_REFUSED: readonly (readonly [RefusalTrigger, string])[] = [
  ['crawl_refused', 'the site refused the crawl'],
  ['nothing_read', 'no page of the site could be read'],
  [
    'too_few_gradeable_after_exclusion',
    `fewer than ${FLOOR} of the pages read are content pages we grade`,
  ],
  ['site_too_small_to_measure', `the site has fewer than ${FLOOR} pages we can grade`],
  ['too_few_gradeable_pages', `the crawl stopped before it read ${FLOOR} pages we can grade`],
  ['no_observed_links', 'no internal link was found between the pages we grade'],
];

/** In place of the Technical SEO grade: with the stored reason, or without one where none is stored. */
export function seoNotGraded(triggers: readonly RefusalTrigger[]): string {
  const why = SEO_REFUSED.find(([t]) => triggers.includes(t))?.[1];
  return `Technical SEO was not graded at this check${why ? `: ${why}` : ''}.`;
}

export const SITE_COPY = {
  /**
   * A check that has not ended, in the head's line. A deferred one reached a limit before it ended (or
   * before it began) and is continued by the pipeline at `deferred_until`, with nothing to ask for.
   */
  underWay: {
    queued: 'check queued',
    running: 'check running',
    deferred: 'check postponed, runs on its own later',
  },
  /** The same of a postponed check where the page says when it runs. */
  postponedUntil: (until: string) => `check postponed until ${until}`,
  /** Each check by its kind, where the site has more than one under way. */
  underWayNamed: (kind: string, status: 'queued' | 'running' | 'deferred', until: string | null) =>
    status === 'deferred'
      ? `${kind} postponed${until === null ? ', runs on its own later' : ` until ${until}`}`
      : `${kind} ${status}`,
  /** The head while a check runs (v2-site.html, "Re-checking"). */
  running: {
    title: (
      host: string,
      trigger: Check['trigger'],
      fix: number | null,
      cadence: string | null,
      about: string | null,
      queued: boolean,
    ) => {
      const what =
        trigger === 'fix_recheck'
          ? `Re-checking ${host}${fix === null ? ' after a fix was marked done' : ` after Fix ${fix} was marked done`}.`
          : trigger === 'scheduled'
            ? `The ${scheduledKind(cadence)} of ${host} is ${queued ? 'waiting its turn' : 'running'}.`
            : trigger === 'deploy'
              ? `Checking ${host} after a deploy.`
              : `Re-checking ${host}.`;
      return about === null ? what : `${what} The last check took ${about}.`;
    },
    /** The head while the check waits for a time the pipeline set; `until` is null for a time not known. */
    postponed: (
      host: string,
      trigger: Check['trigger'],
      fix: number | null,
      cadence: string | null,
      until: string | null,
    ) => {
      const what =
        trigger === 'scheduled'
          ? `The ${scheduledKind(cadence)} of ${host}`
          : trigger === 'fix_recheck'
            ? `The re-check of ${host} after ${fix === null ? 'a fix' : `Fix ${fix}`} was marked done`
            : trigger === 'deploy'
              ? `The check of ${host} after a deploy`
              : trigger === 'manual'
                ? `The re-check of ${host}`
                : `The first check of ${host}`;
      return until === null
        ? `${what} is postponed. It runs on its own later.`
        : `${what} is postponed until ${until}.`;
    },
    /** What kind of check it is, in the head's line. */
    kind: (trigger: Check['trigger'], cadence: string | null) =>
      ({
        first_audit: 'first check',
        manual: 're-check',
        fix_recheck: 're-check after a fix',
        scheduled: scheduledKind(cadence),
        deploy: 'check after a deploy',
      })[trigger],
    whereItIs: 'Where it is',
    askedFor: 'Asked for',
    queued: 'Queued',
    now: 'Now',
    status: { queued: 'waiting its turn', running: 'running', deferred: 'postponed' },
    runsOnItsOwn: 'Runs on its own',
    comparedWith: 'Compared with',
  },
  /** What the latest check read (v2-site.html). */
  read: {
    title: 'What the check read',
    pages: 'Pages',
    found: (crawled: number, discovered: number, graded: number) =>
      `${count(crawled)} of ${count(discovered)} found, ${graded === crawled ? 'every one graded' : `${count(graded)} graded`}`,
    crawlerTests: 'Crawler tests',
    sampled: (n: number) => `${count(n)} pages, sampled by template`,
    census: (n: number) => `${count(n)} pages, every one`,
    links: 'Internal links',
    orphans: 'Orphan pages',
    noLinkIn: (n: number) => `${count(n)} with no link in`,
    deep: 'Deeper than three clicks',
    deepValue: (n: number, avg: string) =>
      `${count(n)} ${plural(n, 'page', 'pages')} · average depth ${avg}`,
    generic: 'Generic anchor text',
    ofLinks: (pct: number) => `${pct}% of links`,
    noJs: 'Text without JavaScript',
    ofText: (pct: number) => `${pct}% of the site’s text`,
  },
  /** The table of each check's grades (v2-site.html). */
  history: {
    title: 'Grades by check',
    since: (n: number, day: string) =>
      `${n} ${plural(n, 'check', 'checks')} since ${day} · newest first`,
    lastOf: (n: number, of: number) => `The last ${n} of ${of} checks · newest first`,
    why: {
      first_audit: 'First check',
      manual: 'Re-check you asked for',
      fix_recheck: 'Re-check after a fix',
      scheduled: 'Scheduled check',
      deploy: 'After a deploy',
    } satisfies Record<Check['trigger'], string>,
  },
  /** The card beside the site page's headline (v2-site.html). */
  facts: {
    thisCheck: 'This check',
    lastCheck: (day: string) => `Last check, ${day}`,
    withheld: 'withheld',
    scored: 'Scored AI crawlers',
    getIn: (n: number, of: number) => `${n} of ${of} get in`,
    next: 'Next check',
    monthlyOnFree: 'Monthly on Free',
  },
  /** The page's headline (v2-site.html screens 1, 3, 10); every name in it comes from a record. */
  sinceWeekday: (day: string) => `Since ${day}’s check`,
  sinceDate: (date: string) => `Since the check of ${date}`,
  headlineBlocked: (since: string | null, uas: string, n: number, host: string) =>
    `${since ? `${since}, ` : ''}${uas} ${n === 1 ? 'is' : 'are'} blocked on ${host}.`,
  headlineStill: (uas: string, n: number, host: string) =>
    `${uas} ${n === 1 ? 'is' : 'are'} still blocked on ${host}.`,
  headlineReopened: (numbers: readonly number[]) =>
    numbers.length === 1
      ? `Fix ${numbers[0]} is open again.`
      : `Fixes ${numbers.slice(0, -1).join(', ')} and ${numbers.at(-1)} are open again.`,
  /**
   * The staging site's deploy hook: what a deploy sends, and where (Goal 1 row 20). Deploys in one
   * clock-aligned DEPLOY_BUCKET_S window find one check (`bucketEnd`, sites-store.ts): a later one
   * in it gets that check while it is queued, and a 409 or 429 once it has started (CTO 057).
   */
  deployHook: 'Deploy hook',
  /**
   * The hook's address is a credential, so it is masked until shown: its signature, the part after
   * the last dot, is drawn as dots, and the site's id before it stays readable.
   */
  deployHookMasked: (url: string) => url.replace(/[^./]+$/, '••••••••'),
  /** The controls beside a masked value; `what` names it to a screen reader. */
  secret: {
    show: 'Show',
    hide: 'Hide',
    copy: 'Copy',
    address: 'the deploy hook address',
    command: 'the deploy command',
  },
  deployHookValue: (url: string) =>
    `POST ${url} after each staging deploy · deploys in the same ${DEPLOY_BUCKET_MINUTES}-minute window share one check`,
  /**
   * How a deploy calls the hook (note 030), in the providers' own words as their pages read on 2 Dec:
   * Vercel (vercel.com/docs/webhooks: account webhooks are on Pro and Enterprise) and Netlify
   * (docs.netlify.com, deploy notifications). Where a page is silent (Netlify's plans, either one
   * limiting the call to a branch or to production) the copy says nothing. The curl line works
   * anywhere a deploy can run a command.
   */
  deployFrom: {
    vercel: {
      label: 'From Vercel',
      value:
        'Needs Vercel Pro or Enterprise. Team Settings › Webhooks: the event Deployment Succeeded, your staging project, and this address as the endpoint.',
    },
    netlify: {
      label: 'From Netlify',
      value:
        'Project configuration › Notifications › Deploy notifications › HTTP Post Request: the event Deploy succeeded, and this address as the URL.',
    },
    other: {
      label: 'From anything else',
      value: (url: string) =>
        `curl -X POST '${url}' as the last step of your staging deploy. Each call checks the staging address above, not a preview’s own address.`,
    },
  },
  /** How long a re-check takes is the site's last check's, or unsaid without one (journey 6b). */
  fixesSub: (minutes: number | null) =>
    `Mark one done and it is re-checked${minutes === null ? '' : ` in ${aboutMinutes(minutes)}, like its last check`}; it closes only when the next crawl agrees.`,
  copyAll: 'Copy all as one prompt',
  /** A site with more fixes than one page has the page's packets copied, and says how many. */
  copySome: (n: number, of: number) => `Copy ${count(n)} of ${count(of)} as one prompt`,
  /** What that button says once pressed: it fetches the prompt, then copies it (issue #683). */
  copyPrompt: {
    copying: 'Copying…',
    copied: 'Copied',
    paywall: 'Copying every fix at once is on a paid plan.',
    none: 'There is no fix to copy here now. Reload this page to see its fixes.',
    failed: 'The fixes could not be fetched. Try again.',
    refused: 'This browser did not allow copying. Open a fix to copy its packet.',
  },
  /** The fixes table of such a site, a page at a time (issue #572). */
  fixPages: {
    more: (n: number) => `${count(n)} more`,
    showFirst: (n: number) => `Show the first ${n}`,
    of: (total: number) => `shown, of ${count(total)} fixes`,
    previous: (n: number) => `Previous ${n}`,
    next: (n: number) => `Next ${n}`,
  },
  /** The expiry's purge step deletes a removed site's checks after RESTORE_DAYS (CC-GL D2). */
  removeNote: `Its history is deleted ${RESTORE_DAYS} ${plural(RESTORE_DAYS, 'day', 'days')} after you remove it`,
  noFixes: 'No fixes are open at the latest check.',
  /** Said under "Fixed, and proven" only when the bound left a proven fix out (note 013). */
  provenBound: (days: number) =>
    `Fixes verified at the latest check or in the last ${days} ${plural(days, 'day', 'days')}.`,
  /** Said there instead when the page did not read every proven fix (issue #572). */
  provenCap: (n: number) => `Up to ${n} verified fixes are listed here, the latest first.`,
  noAlerts: 'No alert rules yet.',
  searchEngineCause: 'allowed by robots.txt; verified bot, not fetched',
  alertsFoot: (to: string) => `Sent to ${to}, once per check, only when something fires.`,
  /** A site whose first check has not ended with a result. */
  firstCheck: {
    /** The card beside a first check's head (v2-site.html). */
    facts: {
      siteAdded: 'Site added',
      whatHappened: 'What happened',
      pagesRead: 'Pages read',
      ended: 'Ended',
      endedValue: (when: string) => `${when}, without a result`,
      grades: 'Grades',
      none: 'none',
      nothingGuessed: 'Nothing is guessed',
      queued: 'Queued',
      soFar: (n: string) => `${n} so far`,
      step: { done: 'done', now: 'now', next: 'next' },
    },
    queued: 'First check queued',
    running: 'First check running',
    deferred: (until: string) => `First check waiting until ${until}`,
    failed: 'First check failed',
    none: 'Not checked yet',
    pagesRead: (n: number, shown: string) => `${shown} ${plural(n, 'page', 'pages')} read so far`,
    body: 'Grades, crawlers and fixes appear here when the first check ends.',
    failedBody: 'The first check ended without a result. Run it again to grade the site.',
    noneBody: 'No check has been asked for yet. Run one to grade the site.',
    watch: 'Watch the check',
  },
  /**
   * A fix marked done and not yet measured again. Reopen is deferred (owner ruling Q4), so the note
   * says what happens next instead of offering an undo.
   */
  markedDoneNote: (day: string) =>
    `marked done ${day}; the next check confirms the fix or reopens it`,
  /** The site settings' fields, on a live page. */
  fields: {
    cadence: 'How often',
    weekday: 'Day',
    hour: (zone: string) => `Hour, ${zone}`,
    competitors: { label: 'Competitor sites', placeholder: 'competitor.example, another.example' },
    staging: { label: 'Staging URL (empty for none)', placeholder: 'staging.example.com' },
    removeConfirm: 'Yes, remove this site',
  },
  /** The fix row's control on a live page. */
  markDone: 'Mark done',
  /** The site's public link (F-123). A v2 mint is unlisted and noindex (`lib/v2/reports/mint.ts`). */
  publicLink: {
    none: 'None yet. A link shows this check to anyone who has it. A new one is unlisted, and search engines are told not to index it.',
    withdrawn: `A public report of this domain was withdrawn, so a new link cannot be made here. Email ${SUPPORT_EMAIL} if you think that is a mistake.`,
    unknown: 'Public links could not be checked just now. Reload this page to try again.',
    hiddenLatest: 'This check’s link is hidden. A new link can be made after the next check.',
    create: 'Create a public link',
    creating: 'Making the link…',
    update: 'New link for the latest check',
    copy: 'Copy link',
    capped: 'You have made today’s links. Try again tomorrow.',
    notFinished: 'Only a finished check can be published.',
    /** The row when the latest check is partial, which a link cannot publish (D-14). */
    partialLatest:
      'The latest check is partial, and only a finished check can be published. A link can be made from a later check that finishes.',
    failed: 'The link could not be made. Try again.',
    signedOut: 'Your session has ended. Sign in again to make a link.',
  },
};

/** Each alert rule as the Site and Alerts screens name it. */
export const ALERT_LABELS: Record<AlertRule['kind'], (threshold: number | null) => string> = {
  crawler_blocked: () => 'A crawler becomes blocked',
  text_drop: (n) => `Text without JavaScript drops more than ${n} points`,
  grade_letter_moved: () => 'A grade moves a full letter',
  new_orphans: () => 'New orphan pages',
  fix_regressed: () => 'A fix you marked done regresses',
  any_change: () => 'Any change at all, including content',
};

// ── Where the site page differs from its locked HTML ───────────────────────────────────────
// Applied in order by the lock comparison (__tests__/v2/site.test.tsx).

const ZONE =
  'FACTS D4 and Q4 (owner ruling): dates and times in the account’s zone, America/Indiana/Indianapolis; the locked page wrote them in UTC';

export const SITE_CHANGES: CopyChange[] = [
  ...railChanges('site'),
  {
    screen: 'site',
    kind: 'ruling',
    locked: 'example-outfitter.com Fri 30 Oct · last check today',
    rendered: `${SITE_COPY.headlineBlocked(
      SITE_COPY.sinceWeekday('Thursday'),
      'Claude-SearchBot',
      1,
      'example-outfitter.com',
    )} Fri 30 Oct · last check today`,
    source:
      'Owner ruling: the approved v2 app design (d1 v2-site.html screen 1; CTO notes 070 and 073) heads the page with what the latest check found, built from its change records (site-headline.ts); the host moves to the top bar',
  },
  {
    screen: 'site',
    kind: 'ruling',
    locked: 'Mark one done and it is re-checked in about 2 minutes;',
    rendered: 'Mark one done and it is re-checked in about 2 minutes, like its last check;',
    source:
      'V2R register, journey rows 6a and 6b (CTO note 016): Mark done is named where it is drawn, and a re-check’s time is the check’s own, never a fixed two minutes (a 2,000-page site took 23)',
  },
  {
    screen: 'site',
    kind: 'ruling',
    locked: 'Its history stays in your account in case you add it back',
    rendered: SITE_COPY.removeNote,
    source:
      'Owner ruling (CC-GL rulings 1, Q1, 2026-11-16): a removed site’s checks and evidence are deleted RESTORE_DAYS days later by the expiry’s purge step, and the add-it-back promise is dropped, not built',
  },
  {
    screen: 'site',
    kind: 'fixture',
    locked:
      'last check today 06:00 · next Fri 6 Nov 06:00 · 214 pages · 15 fixes: the 14 from the audit plus the new ClaudeBot block',
    rendered:
      "last check today 06:02 · next Fri 6 Nov around 06:00 · 214 pages · 16 fixes: the 13 from the audit plus 3 new at Friday's check",
    source:
      'The fixture’s check finished 06:02 in the account’s zone, and fixesAsOf it holds 16 fixes: 13 first seen at the first audit, three (0, 14, 15) at Friday’s; "around" is FACTS H4',
  },
  {
    screen: 'site',
    kind: 'fixture',
    locked: 'Open the ClaudeBot packet',
    rendered: 'Open the Claude-SearchBot packet',
    source:
      'The fixture’s fix 0 removes the Claude-SearchBot block (its crawler_uas); the highest-ranked new fix',
  },
  {
    screen: 'site',
    kind: 'facts',
    locked: '25 Oct the first audit',
    rendered: '24 Oct the first audit',
    source: `${ZONE}: the first audit finished 25 Oct 02:34Z`,
  },
  {
    screen: 'site',
    kind: 'facts',
    locked: 'weekly from Fri 30 Oct 06:00',
    rendered: 'weekly from Fri 30 Oct around 06:00',
    source: 'FACTS H4',
  },
  {
    screen: 'site',
    kind: 'facts',
    locked: 'AI visibility',
    rendered: 'AI readability',
    source: 'FACTS A1',
    all: true,
  },
  {
    screen: 'site',
    kind: 'facts',
    locked: 'Crawler 25 Oct',
    rendered: 'Crawler 24 Oct',
    source: ZONE,
  },
  {
    screen: 'site',
    kind: 'ruling',
    locked: '26 27 28 Thu 29 Fri 30',
    rendered: '26 Oct 27 Oct 28 Oct 29 Oct 30 Oct',
    source:
      'V2R register, F-288 (QA dashboard walk D-25): every check’s column head in one form, its day and month in the account’s zone, with its time where two checks share a day (checkLabels)',
  },
  {
    screen: 'site',
    kind: 'facts',
    locked:
      'Googlebot ● ● ● ● ● ● — Bingbot ● ● ● ● ● ● — GPTBot ■ ■ ■ ■ ■ ■ Cloudflare firewall rule (1020) OAI-SearchBot ▲ ▲ ▲ ▲ ▲ ▲ client-rendered template, 31% ClaudeBot ▲ ▲ ▲ ▲ ▲ ■ robots.txt changed Thu 19:40: ClaudeBot disallowed PerplexityBot ■ ■ ■ ■ ■ ■ Bot Fight Mode challenge',
    rendered: `Googlebot ${SITE_COPY.searchEngineCause} Bingbot ${SITE_COPY.searchEngineCause} OAI-SearchBot client-rendered template, 31% ChatGPT-User client-rendered template, 31% PerplexityBot Bot Fight Mode challenge Claude-SearchBot robots.txt changed Thu 19:40: Claude-SearchBot disallowed GPTBot Cloudflare firewall rule (error 1020) ClaudeBot robots.txt changed Thu 19:40: ClaudeBot disallowed ${TAGGED_UA_LINE}`,
    source:
      'FACTS B2 (row 223: Google and Bing by robots.txt), I6 (eight crawlers, in the check’s order), I2 (PerplexityBot challenged, ○, not blocked) and D1; the cause text is the access segment’s',
  },
  {
    screen: 'site',
    kind: 'fixture',
    locked: 'Fixes · 15, counting the new one',
    rendered: 'Fixes · 16, counting the 3 new',
    source: 'The fixture holds 16 open fixes at Friday’s check, three of them first seen there',
  },
  {
    screen: 'site',
    kind: 'facts',
    locked: 'Effect Status',
    rendered: 'Effect, estimated Status',
    source: 'FACTS A5 (Site page: column header "Effect, estimated")',
  },
  {
    screen: 'site',
    kind: 'fixture',
    locked: 'Remove the ClaudeBot block from robots.txt',
    rendered: 'Remove the Claude-SearchBot block from robots.txt',
    source: 'The fixture’s fix 0 title',
  },
  {
    screen: 'site',
    kind: 'fixture',
    locked: '+ User-agent: ClaudeBot · + Disallow: / · two lines to delete',
    rendered:
      '+ User-agent: ClaudeBot · + User-agent: Claude-SearchBot · + Disallow: / · three lines to delete',
    source: 'The fixture’s change records three added lines in robots.txt (cause.diff.added)',
  },
  {
    screen: 'site',
    kind: 'fixture',
    locked: 'the re-check found 12%, so it stays open',
    // The locked page hides this note on a phone, and so does ours.
    hiddenOnPhone: true,
    rendered: 'the re-check that day did not agree, so it stays open',
    source:
      'The fixture records the re-check’s verdict (reopened, Wed 28 Oct, at check 4) and no text share for it; 12% is the template’s share at the latest check, not the re-check’s',
  },
  {
    screen: 'site',
    kind: 'fixture',
    locked: 'Content +1 SEO open · Pro',
    rendered: 'Content AI after fixes 1 and 2 open',
    source:
      'The fixture’s fix 4 effect, as points() words it (FACTS I11: its AI effect waits on fixes 1 and 2); the account is on Pro, where every fix is plainly open (F-099)',
  },
  {
    screen: 'site',
    kind: 'fixture',
    locked:
      '5–14 Ten more: anchors, depth, spec images, authors, Web Bot Auth, canonicals, pagination, redirect chain, hreflang, JS navigation — +7 SEO',
    rendered:
      '5–15 Eleven more: 7 in Structure and 4 in Content — +7 Technical SEO together; AI effect not yet estimated for 4',
    source:
      'The fixture’s fixes 5 to 15, counted by section; the locked topic words (anchors, depth, …) are shorthand for the fixes’ titles, which Show all lists in full, and the grouped effect is the fixes’ own (groupPoints)',
  },
  {
    screen: 'site',
    kind: 'ruling',
    locked: 'not yet estimated for 4 open · Pro',
    rendered: 'not yet estimated for 4 open',
    source:
      'V2R register, F-099 (CC-45 sweep): an account on Pro has every fix open, so no row is marked as a Pro fix',
  },
  {
    screen: 'site',
    kind: 'facts',
    locked: 'weekly, Fri 06:00 UTC',
    rendered: 'weekly, Fri around 06:00 EST',
    source:
      'FACTS H4 (Site settings row): "around"; D-17: the account’s zone, named as beside every other time',
  },
  {
    screen: 'site',
    kind: 'ruling',
    locked: 'crawlmouse.com/r/example-outfitter-25oct Open',
    rendered: `crawlmouse.com/r/example-outfitter-25oct ${SITE_COPY.publicLink.copy} Open ${SITE_COPY.publicLink.update}`,
    source:
      'V2R register, F-123 (CC-45 sweep): the site page names its public link, with a copy button; the fixture’s link is of an earlier check, so a new one is offered',
  },
  {
    screen: 'site',
    kind: 'fixture',
    locked: 'fired Fri 06:00',
    rendered: 'fired Fri 06:03',
    source: 'The fixture’s alert rules fired at 10:03Z, 06:03 in the account’s zone',
    all: true,
  },
  {
    screen: 'site',
    kind: 'fixture',
    locked: '17 content changes Thu',
    rendered: '17 pages changed content, Fri',
    source: 'The fixture’s content change, as its summary words it, detected at Friday’s check',
  },
];

/**
 * F-099: the fixes table in the engine's order of impact, on the fixture's rows, last of the changes.
 * At both widths, since the locked page hides a fix's note on a phone.
 */
const IMPACT_SOURCE =
  'V2R register, F-099 (CC-45 sweep): rows in impact order, the engine’s rank, as the dashboard and the main button read them; the folded row names the numbers it holds';

SITE_CHANGES.push(
  {
    screen: 'site',
    kind: 'ruling',
    locked:
      '0 Remove the Claude-SearchBot block from robots.txt new Fri robots.txt, Thu 19:40 · + User-agent: ClaudeBot · + User-agent: Claude-SearchBot · + Disallow: / · three lines to delete, then mark done Crawler access +19 AI open Packet 1 Let GPTBot and PerplexityBot through Cloudflare Crawler access +24 AI open Packet 2 Server-render the product template · marked done Wed; the re-check that day did not agree, so it stays open Without JavaScript +22 AI open Packet 3 Link the 7 orphan pages from their collections Structure +4 SEO open Packet 4 Open every product page with a two-sentence answer Content AI after fixes 1 and 2 open Packet 5–15 Eleven more: 7 in Structure and 4 in Content — +7 Technical SEO together; AI effect not yet estimated for 4',
    rendered:
      '1 Let GPTBot and PerplexityBot through Cloudflare Crawler access +24 AI open Packet 2 Server-render the product template · marked done Wed; the re-check that day did not agree, so it stays open Without JavaScript +22 AI open Packet 0 Remove the Claude-SearchBot block from robots.txt new Fri robots.txt, Thu 19:40 · + User-agent: ClaudeBot · + User-agent: Claude-SearchBot · + Disallow: / · three lines to delete, then mark done Crawler access +19 AI open Packet 3 Link the 7 orphan pages from their collections Structure +4 SEO open Packet 5 Replace the generic anchor text on 6 pages Structure +2 SEO open Packet 4, 6–15 Eleven more: 6 in Structure and 5 in Content — +6 Technical SEO together; AI effect not yet estimated for 5',
    hiddenOnPhone: true,
    source: IMPACT_SOURCE,
  },
  {
    screen: 'site',
    kind: 'ruling',
    locked:
      '0 Remove the Claude-SearchBot block from robots.txt new Fri robots.txt, Thu 19:40 · + User-agent: ClaudeBot · + User-agent: Claude-SearchBot · + Disallow: / · three lines to delete, then mark done Crawler access +19 AI open Packet 1 Let GPTBot and PerplexityBot through Cloudflare Crawler access +24 AI open Packet 2 Server-render the product template Without JavaScript +22 AI open Packet 3 Link the 7 orphan pages from their collections Structure +4 SEO open Packet 4 Open every product page with a two-sentence answer Content AI after fixes 1 and 2 open Packet 5–15 Eleven more: 7 in Structure and 4 in Content — +7 Technical SEO together; AI effect not yet estimated for 4',
    rendered:
      '1 Let GPTBot and PerplexityBot through Cloudflare Crawler access +24 AI open Packet 2 Server-render the product template Without JavaScript +22 AI open Packet 0 Remove the Claude-SearchBot block from robots.txt new Fri robots.txt, Thu 19:40 · + User-agent: ClaudeBot · + User-agent: Claude-SearchBot · + Disallow: / · three lines to delete, then mark done Crawler access +19 AI open Packet 3 Link the 7 orphan pages from their collections Structure +4 SEO open Packet 5 Replace the generic anchor text on 6 pages Structure +2 SEO open Packet 4, 6–15 Eleven more: 6 in Structure and 5 in Content — +6 Technical SEO together; AI effect not yet estimated for 5',
    onlyOnPhone: true,
    source: IMPACT_SOURCE,
  },
);

/**
 * F-276: each row's place in the list, 1 first in rank order, and the fix's stored number as its
 * name beside its title; the folded row names the places it holds.
 */
const PLACE_SOURCE =
  'V2R register, F-276 (CTO 081): the first column is the row’s place in rank order, 1 first; the fix’s stored number is its name (“Fix 9”), never its order';

SITE_CHANGES.push(
  {
    screen: 'site',
    kind: 'ruling',
    locked: 'No. Fix Section Effect, estimated Status',
    rendered: `${FIX_PLACE_HEADER} Fix Section Effect, estimated Status`,
    source: PLACE_SOURCE,
  },
  {
    screen: 'site',
    kind: 'ruling',
    locked:
      '1 Let GPTBot and PerplexityBot through Cloudflare Crawler access +24 AI open Packet 2 Server-render the product template · marked done Wed; the re-check that day did not agree, so it stays open Without JavaScript +22 AI open Packet 0 Remove the Claude-SearchBot block from robots.txt new Fri robots.txt, Thu 19:40 · + User-agent: ClaudeBot · + User-agent: Claude-SearchBot · + Disallow: / · three lines to delete, then mark done Crawler access +19 AI open Packet 3 Link the 7 orphan pages from their collections Structure +4 SEO open Packet 5 Replace the generic anchor text on 6 pages Structure +2 SEO open Packet 4, 6–15 Eleven more: 6 in Structure and 5 in Content — +6 Technical SEO together; AI effect not yet estimated for 5',
    rendered:
      '1 Fix 1 · Let GPTBot and PerplexityBot through Cloudflare Crawler access +24 AI open Packet 2 Fix 2 · Server-render the product template · marked done Wed; the re-check that day did not agree, so it stays open Without JavaScript +22 AI open Packet 3 Fix 0 · Remove the Claude-SearchBot block from robots.txt new Fri robots.txt, Thu 19:40 · + User-agent: ClaudeBot · + User-agent: Claude-SearchBot · + Disallow: / · three lines to delete, then mark done Crawler access +19 AI open Packet 4 Fix 3 · Link the 7 orphan pages from their collections Structure +4 SEO open Packet 5 Fix 5 · Replace the generic anchor text on 6 pages Structure +2 SEO open Packet 6–16 Eleven more: 6 in Structure and 5 in Content — +6 Technical SEO together; AI effect not yet estimated for 5',
    hiddenOnPhone: true,
    source: PLACE_SOURCE,
  },
  {
    screen: 'site',
    kind: 'ruling',
    locked:
      '1 Let GPTBot and PerplexityBot through Cloudflare Crawler access +24 AI open Packet 2 Server-render the product template Without JavaScript +22 AI open Packet 0 Remove the Claude-SearchBot block from robots.txt new Fri robots.txt, Thu 19:40 · + User-agent: ClaudeBot · + User-agent: Claude-SearchBot · + Disallow: / · three lines to delete, then mark done Crawler access +19 AI open Packet 3 Link the 7 orphan pages from their collections Structure +4 SEO open Packet 5 Replace the generic anchor text on 6 pages Structure +2 SEO open Packet 4, 6–15 Eleven more: 6 in Structure and 5 in Content — +6 Technical SEO together; AI effect not yet estimated for 5',
    rendered:
      '1 Fix 1 · Let GPTBot and PerplexityBot through Cloudflare Crawler access +24 AI open Packet 2 Fix 2 · Server-render the product template Without JavaScript +22 AI open Packet 3 Fix 0 · Remove the Claude-SearchBot block from robots.txt new Fri robots.txt, Thu 19:40 · + User-agent: ClaudeBot · + User-agent: Claude-SearchBot · + Disallow: / · three lines to delete, then mark done Crawler access +19 AI open Packet 4 Fix 3 · Link the 7 orphan pages from their collections Structure +4 SEO open Packet 5 Fix 5 · Replace the generic anchor text on 6 pages Structure +2 SEO open Packet 6–16 Eleven more: 6 in Structure and 5 in Content — +6 Technical SEO together; AI effect not yet estimated for 5',
    onlyOnPhone: true,
    source: PLACE_SOURCE,
  },
);

SITE_CHANGES.push({
  screen: 'site',
  kind: 'ruling',
  locked: 'Open the Claude-SearchBot packet · +19 AI Grades, six checks',
  rendered:
    'Open the Claude-SearchBot packet · +19 AI This check Technical SEO B+ 80 on Thu B 79 AI readability D 41 on Thu F 22 Scored AI crawlers 2 of 4 get in Next check Fri 6 Nov around 06:00 EST Grades, six checks',
  source:
    'Owner ruling: the approved v2 app design (d1 v2-site.html screen 1, CTO notes 070 and 073) sets a "This check" card beside the headline: each grade beside the one before, the scored AI crawlers that get in, and the next check (view: site.ts siteFacts)',
});

SITE_CHANGES.push({
  screen: 'site',
  kind: 'ruling',
  // 06:02 is left bare: ZONE_CHANGES zone every 06:02 on this screen after this entry (D-17).
  locked: 'estimated for 5 open Show all Settings for this site',
  rendered:
    'estimated for 5 open Show all Grades by check 6 checks since Sat 24 Oct · newest first Check Why it ran Technical SEO AI readability Fri 30 Oct 06:02 Scheduled check B 79 F 22 Thu 29 Oct 08:42 EDT Re-check you asked for B+ 80 D 41 Wed 28 Oct 16:04 EDT Re-check after a fix B+ 80 D 41 Tue 27 Oct 10:32 EDT Re-check you asked for B+ 80 D 41 Mon 26 Oct 09:14 EDT Re-check you asked for B 79 D 41 Sat 24 Oct 22:34 EDT First check B 79 D 41 What the check read Pages 214 of 214 found, every one graded · Homepage 1, Collections 42, Products 158, Blog 13 Crawler tests 50 pages, sampled by template Internal links 779 Orphan pages 7 with no link in Deeper than three clicks 3 pages · average depth 2.4 Generic anchor text 38% of links Text without JavaScript 31% of the site’s text Settings for this site',
  source:
    'Owner ruling: the approved v2 app design (d1 v2-site.html screen 1, CTO notes 070 and 073) adds "Grades by check" after the fixes, each result shown newest first with why it ran, then "What the check read", line by line from the result (view: site.ts gradesByCheck, whatTheCheckRead)',
});

SITE_CHANGES.push({
  screen: 'site',
  kind: 'ruling',
  // Before ZONE_CHANGES, which zone 19:40 after every other entry (D-17).
  locked:
    'Cause now Googlebot allowed by robots.txt; verified bot, not fetched Bingbot allowed by robots.txt; verified bot, not fetched OAI-SearchBot client-rendered template, 31% ChatGPT-User client-rendered template, 31% PerplexityBot Bot Fight Mode challenge Claude-SearchBot robots.txt changed Thu 19:40: Claude-SearchBot disallowed GPTBot Cloudflare firewall rule (error 1020) ClaudeBot robots.txt changed Thu 19:40: ClaudeBot disallowed',
  rendered:
    'Cause now Pages tested Googlebot Search engine allowed by robots.txt; verified bot, not fetched 214 Bingbot Search engine allowed by robots.txt; verified bot, not fetched 214 OAI-SearchBot AI search, scored client-rendered template, 31% 50 ChatGPT-User AI search, scored client-rendered template, 31% 50 PerplexityBot AI search, scored Bot Fight Mode challenge 50 Claude-SearchBot AI search, scored robots.txt changed Thu 19:40: Claude-SearchBot disallowed 214 GPTBot AI training, not scored Cloudflare firewall rule (error 1020) 50 ClaudeBot AI training, not scored robots.txt changed Thu 19:40: ClaudeBot disallowed 214',
  source:
    'Owner ruling: the approved v2 app design (d1 v2-site.html, "What each crawler got back"; CTO notes 070 and 073) names each crawler’s group under it and the pages the latest check tested as it; the per-check glyphs stay until question 002 is answered (view: site.ts crawlers, result.ts crawlerGroup)',
});

SITE_CHANGES.push({
  screen: 'site',
  kind: 'ruling',
  locked: 'AI effect not yet estimated for 5 open Show all',
  rendered: 'AI effect not yet estimated for 5 Show all',
  source:
    'Owner ruling (review of #580, 2026-12-26): the folded row sums up fixes not shown and is not one fix, so it has no "open" status; its control sits in a row under the table, in sight on a phone',
});

export const SITE_ADDITIONS: Addition[] = [
  {
    screen: 'site',
    what: 'A crawler row read aloud in full ("Googlebot: allowed by robots.txt at all six checks"), and each glyph cell’s verdict in words, for screen readers',
    source: 'CC-26 brief, scope 6 (accessibility); FACTS row 223',
  },
  {
    screen: 'site',
    what: 'A site whose first check has not ended: its state, the pages read so far and a link to the check',
    source: 'CC-26b brief, D8',
  },
  {
    screen: 'site',
    what: 'The public link row’s Create control for a seat that may publish, on a site with no link',
    source: 'V2R register, F-123 (CC-45 sweep)',
  },
  {
    screen: 'site',
    what: 'A Mark done control on each fix row still to do, on a live page',
    source: 'CC-26b plan revision R13',
  },
  {
    screen: 'site',
    what: 'A fix marked done and not yet measured: its note says the next check confirms the fix or reopens it; no undo is offered',
    source: 'CC-26b owner ruling Q4',
  },
];
