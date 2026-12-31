/**
 * The body of `/dashboard` for an account on Free (d1 v2-dashboard-free.html, handoff free.md): the
 * headline card with the site's facts, the sites, the fixes Free opens followed by the next ones
 * named with a Pro tag, what Pro adds, and Free's limits. The screen is picked by the effective tier
 * (`v.tier`), never by `state`: a no-card trial past its end is Free by tier while its state still
 * reads pro_trial (account.ts).
 */
import type { Change, Check, Fix, Verdict } from '@crawlmouse/types/v2';
import { isBlocked } from '../sentences';
import { GATES } from '../../entitlement-v2';
import { formatPlanPrice } from '../copy/plan-price';
import { FREE_COPY as COPY } from '../copy/dashboard-free';
import { TRIAL_DAYS } from '../copy/account';
import { calendarDays, dayDate, dayDateYear, hourMinuteZoned, listOf } from '../format';
import { SITE_COPY } from '../copy/site';
import { readerRole, primarySite, primarySites, type AccountView } from './account';
import { aiOf, scheduleCell, seoOf, zoneOf, type GradeCell } from './checks';
import { action, SITE_SETTINGS_ANCHOR, type ActionView } from './account-actions';
import { checkoutOpen } from './account-shell';
import { titleAmong } from './fix-title';
import { effortText } from './segment/fixes';
import { FREE_FIXES } from './free-fixes';
import { incidentAlertsOn, monitoringUiOn, webhooksOn } from '../sprint-switch';
import { proofHref, standingProof } from './fix-proof-link';
import { nextCheckLine, type NextChecks } from './site';
import type { SiteRowView } from './dashboard';

/** The headline card's situations built from today's data (handoff free.md, Screens). */
export type FreeScreen = 'back' | 'first' | 'rechecks' | 'paused' | 'proven' | 'change';

export interface FreeFactView {
  key: string;
  label: string;
  /** The muted line under the label: "The other 13 with Pro", "Monthly on Free". */
  sub: string | null;
  /** The value at the row's right; a grade row draws `grade` instead. */
  value: string | null;
  grade: GradeCell | null;
}

export interface FreeHeadView {
  screen: FreeScreen;
  /** "Sun 8 Nov 2026 · Free". */
  line: string;
  title: string;
  body: string;
  /** The first open fix's effort, "about 10 minutes", which the title names; null without one. */
  firstEffort: string | null;
  /** The primary action first, then the quiet one beside it. */
  actions: ActionView[];
  /** What the facts read: the site's host. */
  factsTitle: string;
  facts: FreeFactView[];
  /** The verdicts behind a "blocked" in the headline, so the copy guard can check the word. */
  verdicts: Verdict[];
}

export interface FreeFixRowView {
  key: string;
  /** "Fix 9": the fix's stored number (F-276). */
  name: string;
  title: string;
  effort: string | null;
  /** "Open the fix" for a fix Free opens; null for one named with a Pro tag. */
  open: ActionView | null;
  pro: boolean;
  /** The fix to start with, tagged so while the first check is new. */
  start: boolean;
}

export interface FreeFixesView {
  title: string;
  line: string;
  rows: FreeFixRowView[];
  /** "And 10 more. Their steps open with Pro."; null when every fix is listed. */
  foot: string | null;
  /** Every live fix of the check. */
  total: number;
}

export interface FreeSiteRowView extends SiteRowView {
  paused: boolean;
  /** Under the host: the site's schedule, or "Paused · history kept". */
  line: string;
  /** The next check, or "With Pro" for a paused site. */
  next: string;
}

export interface FreeProView {
  title: string;
  line: string;
  action: ActionView;
  /** Pro bought directly, beside a trial `action` (`buyProAction`); null otherwise. */
  buy: ActionView | null;
  rows: { key: string; label: string; value: string }[];
}

export interface FreeLimitView {
  key: string;
  label: string;
  value: string;
  note: string;
}

export interface FreeView {
  head: FreeHeadView;
  /** The sites card's note: "1 of 1 checked · 4 paused, their history kept". */
  sitesNote: string;
  sites: FreeSiteRowView[];
  fixes: FreeFixesView | null;
  pro: FreeProView;
  limits: FreeLimitView[];
}

const WEEKDAYS_LONG = [
  '',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
];

/** The open fixes, then this many more named with a Pro tag, as the design lists them. */
const PRO_NAMED = 3;

/** What the Pro action reads of an account: its state, and the states it has been in. */
export interface ProReader {
  account: {
    state: AccountView['account']['state'];
    state_history: readonly Pick<AccountView['account']['state_history'][number], 'state'>[];
  };
}

/** Whether the account may still start the trial: Free, and no trial in its history (startPro). */
export const trialOpen = (v: ProReader) =>
  v.account.state === 'free' && !v.account.state_history.some((h) => h.state.endsWith('_trial'));

/**
 * The Pro action every Free screen offers: the trial while it is open, else Keep Pro. Both open
 * Plan & billing, where the choice is made on a page that states its terms (b2 Q4).
 */
export function proAction(v: ProReader, context: string | null, primary = false): ActionView {
  return action(
    'plan',
    trialOpen(v) ? COPY.startPro(TRIAL_DAYS) : COPY.keepPro(formatPlanPrice('pro')),
    {},
    { context, primary },
  );
}

/**
 * Pro bought directly, beside a trial the account may still start (#498): a form that posts to the
 * checkout, monthly and with no trial. Null for any seat but the owner's, which the checkout refuses,
 * while paid plans are not open, and once the trial is used, when Keep Pro stands in its place.
 */
export function buyProAction(v: AccountView): ActionView | null {
  if (!trialOpen(v) || readerRole(v) !== 'owner' || !checkoutOpen()) return null;
  return action(
    'keepPlan',
    COPY.buyPro(formatPlanPrice('pro')),
    {},
    { fields: { plan: 'pro', interval: 'month', accountId: v.account.id } },
  );
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The site's re-checks the cap counts at `now`: manual and fix re-checks queued in the rolling 24
 * hours (the start statement in 20261112000001_v2_026b_sites_fixes.sql), oldest first.
 */
export function countedRechecks(v: AccountView, siteId: string): Check[] {
  const now = Date.parse(v.now);
  return v.d.checks
    .filter(
      (c) =>
        c.site_id === siteId &&
        (c.trigger === 'manual' || c.trigger === 'fix_recheck') &&
        Date.parse(c.queued_at) > now - DAY_MS &&
        Date.parse(c.queued_at) <= now,
    )
    .sort((a, b) => Date.parse(a.queued_at) - Date.parse(b.queued_at));
}

/** The crawler's verdict at the check that found the change, when it is a blocking one (FACTS I2). */
function blockingVerdict(v: AccountView, c: Change): Verdict | null {
  const verdict =
    v.d.checks.find((x) => x.id === c.check_id)?.crawlers.find((x) => x.ua === c.ua)?.verdict ??
    null;
  return verdict !== null && isBlocked(verdict) ? verdict : null;
}

/** The account's state at `ts`, from its history (the last entry that began by then). */
const stateAt = (v: AccountView, ts: string) =>
  [...v.account.state_history]
    .filter((h) => Date.parse(h.since) <= Date.parse(ts))
    .sort((x, y) => Date.parse(x.since) - Date.parse(y.since))
    .at(-1)?.state ?? v.account.state;

const isStaging = (v: AccountView, siteId: string) =>
  v.d.sites.find((s) => s.id === siteId)?.staging_of_site_id != null;

export function freeView(
  v: AccountView,
  result: Check | null,
  fixes: readonly Fix[],
  /** How many live fixes the site has; `fixes` holds the first of them (`liveFixCount`). */
  total: number,
  rows: readonly SiteRowView[],
  firstRun: boolean,
  next: NextChecks | undefined,
  sitesNote: string,
): FreeView | null {
  if (!result) return null;
  const zone = zoneOf(v);
  const primary = primarySite(v);
  const open = fixes.slice(0, FREE_FIXES);
  const first = open[0] ?? null;
  const effort = first ? effortText(first) : null;
  const nextAt = nextCheckLine(primary, v, next, (ts) => dayDate(ts, zone));
  // Shown twice, here and on the Pro card: each copy names where it is to a screen reader.
  // With no fix to open, the Pro action is the screen's one primary.
  const pro = proAction(v, COPY.inSummary, fixes.length === 0);
  const owner = readerRole(v) === 'owner';
  const openFirst = first
    ? action(
        'packet',
        COPY.openFix(first.number),
        { checkId: result.id, fixId: first.id },
        { primary: true },
      )
    : null;
  const counted = countedRechecks(v, primary.id);
  const cap = GATES.free.manualChecksPerSiteDay;
  const capped = counted.length >= cap;
  // Screen 4 names one paused site; with several paused the back-on-Free screen lists them.
  const pausedSites = primarySites(v).filter((s) => s.paused);
  const paused = pausedSites.length === 1 ? pausedSites[0]! : null;
  // A fix the latest check, a fix re-check, proved: its standing proof is that check (screen 2).
  const provenFix =
    result.trigger === 'fix_recheck'
      ? (v.d.fixes
          .filter((f) => f.site_id === primary.id)
          .filter((f) => standingProof(v.d, f.id, v.now)?.checkId === result.id)
          .sort((a, b) => a.number - b.number)[0] ?? null)
      : null;
  // A crawler block Free's own scheduled check found, with the time its cause changed (screen 9). A
  // check that ran during a trial or on Pro is not Free's monthly finding, so it does not lead.
  const blockedBy =
    result.trigger === 'scheduled' && stateAt(v, result.queued_at) === 'free'
      ? (v.d.changes.find(
          (c) =>
            c.check_id === result.id &&
            c.kind === 'opened' &&
            c.severity === 'bad' &&
            c.subject === 'crawler_access' &&
            c.ua !== null &&
            c.cause?.changed_at &&
            blockingVerdict(v, c) !== null,
        ) ?? null)
      : null;
  const screen: FreeScreen = capped
    ? 'rechecks'
    : paused
      ? 'paused'
      : provenFix
        ? 'proven'
        : blockedBy
          ? 'change'
          : firstRun
            ? 'first'
            : 'back';
  const at = (ts: string) => `${dayDate(ts, zone)}, ${hourMinuteZoned(ts, zone)}`;

  const head: FreeHeadView = {
    screen,
    line: `${dayDateYear(v.now, zone)} · Free`,
    title:
      fixes.length === 0
        ? COPY.nothingToFix(screen === 'first', primary.host)
        : screen === 'first'
          ? COPY.firstTitle(total, open.length)
          : COPY.backTitle(open.length, primary.host, first?.number ?? null, effort),
    body:
      screen === 'first'
        ? COPY.firstBody(
            first ? titleAmong(first, fixes) : null,
            first?.number ?? null,
            effort,
            nextAt,
          )
        : COPY.backBody(
            primary.host,
            primary.schedule &&
              primary.schedule.cadence !== 'on_deploy' &&
              primary.schedule.iso_weekday
              ? WEEKDAYS_LONG[primary.schedule.iso_weekday]!
              : null,
            open.length,
            nextAt,
          ),
    firstEffort: effort,
    actions: [openFirst, owner ? pro : null].filter((a): a is ActionView => a !== null),
    verdicts: [],
    factsTitle: primary.host,
    facts: [
      { key: 'seo', label: 'Technical SEO', sub: null, value: null, grade: seoOf(result) },
      { key: 'ai', label: 'AI readability', sub: null, value: null, grade: aiOf(result) },
      {
        key: 'fixes',
        label: 'Fixes',
        sub: total > open.length ? COPY.otherWithPro(total - open.length) : null,
        value: fixes.length ? COPY.fixesOpen(open.length, total) : COPY.noneFound,
        grade: null,
      },
      {
        key: 'next',
        label: 'Next check',
        sub: COPY.monthlyOnFree,
        value: nextAt ?? COPY.notScheduled,
        grade: null,
      },
    ],
  };

  if (screen === 'rechecks') {
    // The next is free when the oldest re-check still counted leaves the 24 hours (offset count − cap).
    const nextFree = new Date(
      Date.parse(counted[counted.length - cap]!.queued_at) + DAY_MS,
    ).toISOString();
    head.title = COPY.rechecksTitle(cap, primary.host);
    head.body = COPY.rechecksBody(at(nextFree), GATES.pro.manualChecksPerSiteDay);
    head.actions = owner ? [proAction(v, COPY.inSummary, true)] : [];
    head.factsTitle = COPY.rechecksFactsTitle;
    head.facts = [
      ...counted.map((c) => ({
        key: c.id,
        label: at(c.queued_at),
        sub: null,
        value: c.trigger === 'fix_recheck' ? COPY.fixRecheck : COPY.runByYou,
        grade: null,
      })),
      { key: 'next', label: COPY.nextLabel, sub: null, value: at(nextFree), grade: null },
    ];
  } else if (screen === 'proven' && provenFix) {
    const proof = standingProof(v.d, provenFix.id, v.now)!;
    const marked = v.d.fix_events
      .filter(
        (e) =>
          e.fix_id === provenFix.id &&
          e.kind === 'marked_done' &&
          Date.parse(e.at) <= Date.parse(proof.at),
      )
      .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
      .at(-1);
    const before = v.d.checks.find((c) => c.id === result.previous_check_id) ?? null;
    const crawlerFix =
      provenFix.type.endsWith('_blocks_crawler') && provenFix.crawler_uas.length > 0;
    head.title = crawlerFix
      ? COPY.provenCrawlers(listOf(provenFix.crawler_uas), primary.host)
      : COPY.provenFix(provenFix.number, primary.host);
    head.body = COPY.provenBody(
      provenFix.number,
      marked ? hourMinuteZoned(marked.at, zone) : null,
      hourMinuteZoned(proof.at, zone),
    );
    const openProof: ActionView = {
      ...action(
        'packet',
        COPY.openTheProof,
        { checkId: proof.checkId, fixId: provenFix.id },
        { primary: true },
      ),
      // The proof's link is the one the change log and the site page use (fix-proof-link.ts).
      href: proofHref(proof),
    };
    head.actions = [openProof, owner ? pro : null].filter((x): x is ActionView => x !== null);
    head.factsTitle = COPY.beforeAfter(provenFix.number);
    head.facts = [
      {
        key: 'before',
        label: before ? COPY.beforeOn(dayDate(before.finished_at!, zone)) : COPY.beforeLabel,
        sub: null,
        value: null,
        grade: before ? aiOf(before) : null,
      },
      {
        key: 'after',
        label: COPY.afterOn(dayDate(result.finished_at!, zone)),
        sub: null,
        value: null,
        grade: aiOf(result),
      },
      {
        key: 'rechecks',
        label: COPY.rechecksFactsTitle,
        sub: COPY.rechecksPerDay(cap),
        value: `${counted.length} of ${cap}`,
        grade: null,
      },
    ];
  } else if (screen === 'change' && blockedBy) {
    const changedAt = blockedBy.cause!.changed_at!;
    const lag = calendarDays(changedAt, blockedBy.detected_at, zone);
    const move = v.d.changes
      .filter((c) => c.check_id === result.id && c.subject === 'grade')
      .flatMap((c) => c.grade_deltas)
      .find((g) => g.grade === 'ai_readability');
    const fix = blockedBy.fix_id ? (fixes.find((f) => f.id === blockedBy.fix_id) ?? null) : null;
    const opens = fix !== null && open.includes(fix);
    head.verdicts = [blockingVerdict(v, blockedBy)!];
    head.title = COPY.blockedTitle(blockedBy.ua!, primary.host, dayDate(changedAt, zone));
    head.body = COPY.blockedBody(
      dayDate(blockedBy.detected_at, zone),
      lag,
      blockedBy.where,
      move ? `${move.from_grade} ${move.from_score}` : null,
      move ? `${move.to_grade} ${move.to_score}` : null,
      fix ? fix.number : null,
      fix ? effortText(fix) : null,
    );
    head.actions = [
      opens
        ? action(
            'packet',
            COPY.openFix(fix.number),
            { checkId: result.id, fixId: fix.id },
            { primary: true },
          )
        : null,
      owner ? proAction(v, COPY.inSummary, !opens) : null,
    ].filter((x): x is ActionView => x !== null);
    head.factsTitle = COPY.whatChanged;
    head.facts = [
      {
        key: 'where',
        label: blockedBy.where,
        sub: COPY.changedOn(`${dayDate(changedAt, zone)} ${hourMinuteZoned(changedAt, zone)}`),
        value: blockedBy.cause!.diff?.added.join(' · ') ?? null,
        grade: null,
      },
      ...(move
        ? [
            {
              key: 'grade',
              label: 'AI readability',
              sub: null,
              value: `${move.from_grade} ${move.from_score} → ${move.to_grade} ${move.to_score}`,
              grade: null,
            },
          ]
        : []),
      {
        key: 'found',
        label: COPY.foundLabel,
        sub: COPY.proWeekly,
        value: COPY.daysLater(lag),
        grade: null,
      },
    ];
  } else if (screen === 'paused' && paused) {
    head.title = COPY.pausedTitle(paused.host);
    head.body = COPY.pausedBody(primary.host, paused.host, SITE_COPY.removeNote);
    head.actions = [
      owner ? proAction(v, COPY.inSummary, true) : null,
      action(
        'sitePage',
        COPY.removeThisSite,
        { id: primary.id },
        { query: `#${SITE_SETTINGS_ANCHOR}` },
      ),
    ].filter((x): x is ActionView => x !== null);
    head.factsTitle = COPY.sitesFactsTitle;
    head.facts = [
      {
        key: 'free',
        label: 'Free',
        sub: COPY.checkedMonthly,
        value: COPY.siteCount(GATES.free.sites),
        grade: null,
      },
      {
        key: 'pro',
        label: 'Pro',
        sub: COPY.checkedWeekly,
        value: COPY.siteCount(GATES.pro.sites),
        grade: null,
      },
      { key: 'paused', label: paused.host, sub: COPY.historyKept, value: 'paused', grade: null },
    ];
  }

  const listed = fixes.slice(0, open.length + PRO_NAMED);
  const fixesView: FreeFixesView | null = fixes.length
    ? {
        title: 'Fixes',
        line: COPY.fixesLine(open.length, total, dayDate(result.finished_at!, zone)),
        rows: listed.map((f, i) => {
          const isOpen = i < open.length;
          return {
            key: f.id,
            name: `Fix ${f.number}`,
            title: titleAmong(f, fixes),
            effort: effortText(f),
            open: isOpen
              ? action(
                  'packet',
                  COPY.openTheFix,
                  { checkId: result.id, fixId: f.id },
                  { context: `Fix ${f.number}` },
                )
              : null,
            pro: !isOpen,
            start: firstRun && i === 0,
          };
        }),
        foot: total > listed.length ? COPY.moreWithPro(total - listed.length) : null,
        total,
      }
    : null;

  const sites: FreeSiteRowView[] = rows.map((r) => {
    const site = v.d.sites.find((s) => s.id === r.key)!;
    return {
      ...r,
      paused: site.paused,
      // Free runs monthly whatever the saved cadence (Q4): the line says the cadence it runs at.
      line: site.paused
        ? COPY.pausedLine
        : site.schedule?.cadence === 'weekly'
          ? scheduleCell({ ...site, schedule: { ...site.schedule, cadence: 'monthly' } })
          : r.schedule,
      next: site.paused
        ? COPY.withPro
        : (nextCheckLine(site, v, next, (ts) => dayDate(ts, zone)) ?? COPY.notScheduled),
    };
  });

  return {
    head,
    sitesNote,
    sites,
    fixes: fixesView,
    pro: {
      title: COPY.proTitle,
      line: trialOpen(v)
        ? `${COPY.proPrice(formatPlanPrice('pro'), formatPlanPrice('pro', 'year'))} · ${COPY.trialFree(TRIAL_DAYS)}`
        : COPY.proPrice(formatPlanPrice('pro'), formatPlanPrice('pro', 'year')),
      action: proAction(v, COPY.inProCard),
      buy: buyProAction(v),
      rows: COPY.proRows(GATES.pro.sites, GATES.pro.seats, GATES.pro.slack, {
        watched: monitoringUiOn(v.userId),
        incidents: incidentAlertsOn(v.userId),
        webhooks: webhooksOn(v.userId),
      }),
    },
    limits: [
      {
        key: 'sites',
        label: 'Sites checked',
        value: `${sites.filter((s) => !s.paused && s.key !== undefined && !isStaging(v, s.key)).length} of ${GATES.free.sites}`,
        note: COPY.limitSites,
      },
      {
        key: 'seats',
        label: 'Seats',
        // The owner holds a seat whether or not the records list one (a stand-in account).
        value: `${Math.max(1, v.d.seats.length)} of ${GATES.free.seats}`,
        note: COPY.limitSeats,
      },
      {
        key: 'rechecks',
        label: 'Re-checks',
        value: `${GATES.free.manualChecksPerSiteDay} a day`,
        note: COPY.limitRechecks,
      },
      {
        key: 'fixes',
        label: 'Fixes you can open',
        value: `${GATES.free.fixesVisible} a check`,
        note: COPY.limitFixes,
      },
    ],
  };
}
