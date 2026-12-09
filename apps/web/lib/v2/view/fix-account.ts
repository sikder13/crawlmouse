/**
 * The signed-in fix page (d1/research/v2-fix.html): the screen a fix is on, read from its status,
 * its events and its re-check, and the head that screen opens with. The steps below the head are the
 * fix page's own (`fixView` in ./fix); this file only decides what is said above them.
 */
import type { Fix, FixEvent } from '@crawlmouse/types/v2';
import { FIX_ACCOUNT_COPY as COPY } from '../copy/fix-account';
import { dayDate, dayDateYear, hourMinuteZoned } from '../format';
import { aboutMinutes, recheckMinutes } from '../recheck';
import { resultChecks, type AccountView } from './account';
import { action, type ActionView } from './account-actions';
import { proAction } from './dashboard-free';
import { proofHref, standingProof } from './fix-proof-link';
import { auditHrefs } from './audit-hrefs';
import { fixView, type FixView } from './fix';
import { accountShellView, type ShellView } from './account-shell';
import type { SeatRole } from '../account/profile';
import { FREE_FIXES, isFreeFix } from './free-fixes';

export type FixAccountScreen =
  | 'open'
  | 'rechecking'
  | 'reopened'
  | 'proven'
  | 'locked'
  | 'no_answer';

export interface FixAccountView {
  screen: FixAccountScreen;
  fixId: string;
  number: number;
  /** "example-outfitter.com · Fix 0 · found Fri 30 Oct 2026". */
  crumb: string;
  title: string;
  /** Null where the screen says nothing below its title. */
  body: string | null;
  /** The head's one action: Mark done, Run a check now, Go to Sites, Open the proof, or the Pro ask. */
  primary: ActionView | null;
}

const ms = (ts: string) => Date.parse(ts);

/** "6th": the numeral with its suffix, as the design names a rank. */
function rankOrdinal(n: number): string {
  const teen = n % 100 >= 11 && n % 100 <= 13;
  const suffix = teen ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10];
  return `${n}${suffix ?? 'th'}`;
}

/** The title as the second half of a sentence: its first letter lowered unless the word is a name. */
function inSentence(title: string): string {
  const t = title.replace(/[.\s]+$/, '');
  return /^[A-Z][a-z]/.test(t) ? `${t[0]!.toLowerCase()}${t.slice(1)}` : t;
}

function lastEvent<K extends FixEvent['kind']>(
  events: readonly FixEvent[],
  fixId: string,
  kind: K,
  before = Infinity,
): Extract<FixEvent, { kind: K }> | undefined {
  return events
    .filter((e): e is Extract<FixEvent, { kind: K }> => e.fix_id === fixId && e.kind === kind)
    .filter((e) => ms(e.at) <= before)
    .sort((a, b) => ms(a.at) - ms(b.at))
    .at(-1);
}

/** The cadence a site's scheduled check runs at for this account: Free runs monthly whatever is saved. */
function cadenceOf(v: AccountView, siteId: string): string {
  if (v.tier === 'free') return 'monthly';
  const cadence = v.d.sites.find((s) => s.id === siteId)?.schedule?.cadence;
  return cadence === 'weekly' || cadence === 'monthly' ? cadence : 'scheduled';
}

export function fixAccountView(v: AccountView, fixId: string): FixAccountView {
  const fix: Fix | undefined = v.d.fixes.find((f) => f.id === fixId);
  if (!fix) throw new Error(`No fix ${fixId} at ${v.now}`);
  const site = v.d.sites.find((s) => s.id === fix.site_id);
  if (!site) throw new Error(`No site ${fix.site_id}`);
  const zone = v.account.timezone;
  const n = fix.number;
  const checks = resultChecks(v, site.id);
  const latest = checks.at(-1);
  const firstSeen = v.d.checks.find((c) => c.id === fix.first_seen_check_id);
  const crumb = COPY.crumb(site.host, n, firstSeen ? dayDateYear(firstSeen.queued_at, zone) : '');
  const base = { fixId, number: n, crumb };
  const time = (ts: string) => hourMinuteZoned(ts, zone);
  const markDone = action('markDone', COPY.markDone, { id: fix.id }, { primary: true });

  const marked = lastEvent(v.d.fix_events, fix.id, 'marked_done');
  // The re-check this mark queued: the site's first fix re-check at or after the mark.
  const recheck = marked
    ? v.d.checks
        .filter((c) => c.site_id === site.id && c.trigger === 'fix_recheck')
        .filter((c) => ms(c.queued_at) >= ms(marked.at))
        .sort((a, b) => ms(a.queued_at) - ms(b.queued_at))[0]
    : undefined;

  if (fix.status === 'verified_resolved') {
    const verified = lastEvent(v.d.fix_events, fix.id, 'verified');
    const by = verified && v.d.checks.find((c) => c.id === verified.check_id);
    const mark = verified && lastEvent(v.d.fix_events, fix.id, 'marked_done', ms(verified.at));
    const sameDay = (a: string, b: string) => dayDate(a, zone) === dayDate(b, zone);
    const body =
      verified && by && mark
        ? by.trigger === 'fix_recheck'
          ? COPY.provenByRecheck(time(mark.at), time(verified.at))
          : COPY.provenByCheck(
              sameDay(mark.at, verified.at)
                ? `at ${time(mark.at)}`
                : `${dayDate(mark.at, zone)} at ${time(mark.at)}`,
              cadenceOf(v, site.id),
              dayDate(by.queued_at, zone),
            )
        : null;
    const proof = standingProof(v.d, fix.id, v.now);
    return {
      ...base,
      screen: 'proven',
      title: COPY.proven(inSentence(fix.title)),
      body,
      primary:
        v.tier === 'free' || !proof
          ? action('dashboard', COPY.goToSites, {}, { primary: true })
          : {
              ...action(
                'packet',
                COPY.openTheProof,
                { checkId: proof.checkId, fixId: fix.id },
                { primary: true },
              ),
              // The proof's link is the one the change log and the site page use (fix-proof-link.ts).
              href: proofHref(proof),
            },
    };
  }

  if (v.tier === 'free' && latest && !isFreeFix(v.d, latest, fix)) {
    return {
      ...base,
      screen: 'locked',
      title: COPY.locked(n),
      body: fix.rank === null ? null : COPY.lockedBody(FREE_FIXES, rankOrdinal(fix.rank)),
      primary: proAction(v, null, true),
    };
  }

  // A re-check under way at `now` is not in the history yet (viewAt keeps it in `inFlight`).
  const running =
    marked &&
    v.inFlight.find(
      (f) => f.siteId === site.id && f.trigger === 'fix_recheck' && ms(f.queuedAt) >= ms(marked.at),
    );
  if (fix.status === 'marked_done' && running) {
    const minutes = recheckMinutes(checks.filter((c) => c.finished_at !== null).at(-1));
    return {
      ...base,
      screen: 'rechecking',
      title: COPY.rechecking(site.host, n, minutes === null ? null : aboutMinutes(minutes)),
      body: COPY.recheckingBody,
      primary: null,
    };
  }

  if (fix.status === 'reopened') {
    const reopened = lastEvent(v.d.fix_events, fix.id, 'reopened');
    const mark = reopened && lastEvent(v.d.fix_events, fix.id, 'marked_done', ms(reopened.at));
    const by = reopened && v.d.checks.find((c) => c.id === reopened.check_id);
    return {
      ...base,
      screen: 'reopened',
      title: COPY.reopened(n),
      body: mark && by?.finished_at ? COPY.reopenedBody(time(mark.at), time(by.finished_at)) : null,
      primary: markDone,
    };
  }

  if (
    fix.status === 'unable_to_verify' ||
    (fix.status === 'marked_done' && recheck?.status === 'failed')
  ) {
    return {
      ...base,
      screen: 'no_answer',
      title: COPY.noAnswer(n),
      body: COPY.noAnswerBody(cadenceOf(v, site.id)),
      primary: action('runCheck', COPY.runCheckNow, { id: site.id }, { primary: true }),
    };
  }

  return {
    ...base,
    screen: 'open',
    title: `${fix.title.replace(/[.\s]+$/, '')}.`,
    body: null,
    // A fix already marked done, waiting on the site's next check, is not marked again.
    primary: fix.status === 'marked_done' ? null : markDone,
  };
}

/** The signed-in fix page: the account's rail, the head above, and the fix page's own steps below. */
export interface FixAccountPage {
  shell: ShellView;
  head: FixAccountView;
  /** The fix as the fix page reads it at the site's latest result: its steps, its wall, or closed. */
  fix: FixView;
  /** What a closed fix says where the steps would be. */
  closed: string | null;
  /** The card beside the head: this fix, where its re-check is, the proof, or what happened. */
  facts: { title: string; rows: FactRow[] };
  /** The next live fix in order, linked to its page; null on a closed fix. */
  next: { label: string; href: string } | null;
}

export interface FactRow {
  label: string;
  value: string;
  note: string | null;
}

export function fixAccountPage(
  v: AccountView,
  fixId: string,
  { role }: { role: SeatRole },
): FixAccountPage {
  const head = fixAccountView(v, fixId);
  const fix = v.d.fixes.find((f) => f.id === fixId)!;
  const latest = resultChecks(v, fix.site_id).at(-1);
  if (!latest) throw new Error(`No result check for the site of fix ${fixId}`);
  const page = fixView(v.d, latest.id, fixId, {
    plan: v.tier === 'free' ? 'free' : 'pro',
    rerun: false,
    hrefs: auditHrefs(latest.id),
  });
  return {
    shell: accountShellView(v, 'Sites', { role }),
    head,
    fix: page,
    closed: head.screen === 'proven' ? COPY.closed : null,
    facts: factsOf(v, fix, head, page),
    next: page.frame.next,
  };
}

function factsOf(
  v: AccountView,
  fix: Fix,
  head: FixAccountView,
  page: FixView,
): FixAccountPage['facts'] {
  const zone = v.account.timezone;
  const time = (ts: string) => hourMinuteZoned(ts, zone);
  const row = (label: string, value: string, note: string | null = null): FactRow => ({
    label,
    value,
    note,
  });
  const tile = (label: string) => page.head.tiles.find((t) => t.label === label)?.value ?? null;
  const effort = tile('Effort');
  const pages = tile('Pages affected');
  const effect = row(COPY.effect, page.head.points, page.head.unit);
  const kept = (r: (FactRow | null)[]) => r.filter((x): x is FactRow => x !== null);
  const marked = lastEvent(v.d.fix_events, fix.id, 'marked_done');

  switch (head.screen) {
    case 'open':
      return {
        title: COPY.thisFix,
        rows: kept([
          effect,
          effort ? row(COPY.effort, effort) : null,
          pages ? row(COPY.pages, pages) : null,
          row(COPY.confidence, page.head.recommendation.label),
        ]),
      };
    case 'locked':
      return {
        title: COPY.fixNamed(fix.number, fix.title),
        rows: kept([
          effect,
          effort ? row(COPY.effort, effort) : null,
          pages ? row(COPY.pages, pages) : null,
        ]),
      };
    case 'rechecking':
      return {
        title: COPY.whereItIs,
        rows: kept([
          marked ? row(COPY.markedDone, time(marked.at)) : null,
          row(COPY.recheck, COPY.running),
          row(COPY.then, COPY.closesOrReopens),
        ]),
      };
    case 'reopened': {
      const reopened = lastEvent(v.d.fix_events, fix.id, 'reopened');
      const mark = reopened && lastEvent(v.d.fix_events, fix.id, 'marked_done', ms(reopened.at));
      const by = reopened && v.d.checks.find((c) => c.id === reopened.check_id);
      return {
        title: COPY.theRecheck,
        rows: kept([
          mark ? row(COPY.markedDone, `${dayDate(mark.at, zone)} ${time(mark.at)}`) : null,
          by?.finished_at ? row(COPY.rechecked, time(by.finished_at)) : null,
          reopened ? row(COPY.reopenedAt, time(reopened.at)) : null,
          effort ? row(COPY.effort, effort) : null,
        ]),
      };
    }
    case 'proven': {
      const verified = lastEvent(v.d.fix_events, fix.id, 'verified');
      const by = verified && v.d.checks.find((c) => c.id === verified.check_id);
      // The proof's own measured lines, where they read "label: value".
      const measured =
        page.kind === 'resolved' && page.proof?.kind === 'shown'
          ? page.proof.lines
              .map((l) => /^([^:]+): (.+)$/.exec(l))
              .filter((m): m is RegExpExecArray => m !== null)
              .map((m) => row(m[1]!, m[2]!))
          : [];
      return {
        title: COPY.theProof,
        rows: kept([
          ...measured,
          verified && by
            ? row(
                COPY.verifiedBy,
                COPY.checkOf(
                  by.trigger === 'fix_recheck'
                    ? COPY.recheckNoun
                    : `${cadenceOf(v, fix.site_id)} check`,
                  `${dayDate(verified.at, zone)} ${time(verified.at)}`,
                ),
              )
            : null,
        ]),
      };
    }
    case 'no_answer': {
      const unable = lastEvent(v.d.fix_events, fix.id, 'unable_to_verify');
      return {
        title: COPY.whatHappened,
        rows: kept([
          marked ? row(COPY.markedDone, time(marked.at), COPY.keptNote) : null,
          row(COPY.recheck, COPY.couldNotVerify, unable ? time(unable.at) : null),
          row(COPY.nextLabel, COPY.nextCheck(cadenceOf(v, fix.site_id))),
        ]),
      };
    }
  }
}
