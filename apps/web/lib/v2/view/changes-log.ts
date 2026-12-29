/**
 * The account Changes log as data (D3). It has no artboard: its rows are CC-23's change rows
 * (`rowOf`, drawn by `ChangeTable`), over every change of the viewer's account at `now`, newest
 * first, with the site as the first column. Three filters (site, kind, since) are links that set the
 * page's query (ARCH-2 §5: `GET /changes?site=&kind=&since=`). A kind the contract does not name or
 * an unknown since is ignored, as if that filter were not set. A site the account does not hold is
 * ignored too, and the page says so (F-130), in the same words whether or not the id exists.
 */
import { jobsOf, unfinishedJobs } from './jobs';
import { instant, type Change, type Check, type Verdict } from '@crawlmouse/types/v2';
import { CHANGES_LOG_COPY as COPY } from '../copy/changes-log';
import { findCheck } from '../fixtures';
import { dayDate, dayDateYear, hourMinuteZoned, weekdayLong } from '../format';
import { auditHref, auditHrefs } from './audit-hrefs';
import {
  readerRole,
  resultChecks,
  viewAt,
  type AccountDataset,
  type AccountView,
  type Viewer,
} from './account';
import { accountShellView, newChanges, type ShellView } from './account-shell';
import { listedChanges } from './listed-changes';
import { everySectionMeasured } from './section-measured';
import { firstSeenOf, rowOf, TRIGGERS, type ChangeRowView } from './segment/changes';

const DAY_MS = 86_400_000;

/** The since filter's choices: how far back from `now`, in days (null: every change). */
export const CHANGES_LOG_SINCE = [
  { key: 'all', label: 'Any time', days: null },
  { key: '30d', label: 'Last 30 days', days: 30 },
  { key: '7d', label: 'Last 7 days', days: 7 },
  { key: '24h', label: 'Last 24 hours', days: 1 },
] as const;

type SinceKey = (typeof CHANGES_LOG_SINCE)[number]['key'];

/** The contract's change kinds, in the order the filter lists them. */
const KIND_ORDER: readonly Change['kind'][] = ['opened', 'resolved', 'changed', 'baseline'];

export interface ChangesLogQuery {
  site?: string;
  kind?: string;
  since?: string;
}

export interface FilterLinkView {
  label: string;
  href: string;
  current: boolean;
}

export interface ChangesLogRowView extends ChangeRowView {
  /** The time of day, with its zone: the day is the group's. */
  time: string;
  /** The row's one link: its fix when it has one, otherwise the check that found it. */
  link: { label: string; href: string };
}

export interface ChangesBandView {
  /** The crawler's verdict behind a "blocked" title (FACTS I2), for the page to vouch it. */
  verdicts: Verdict[];
  eyebrow: string;
  title: string;
  lead: string;
  action: { label: string; href: string } | null;
  facts: { title: string; rows: { label: string; value: string; sub: string }[] };
}

export interface ChangesLogView {
  shell: ShellView;
  title: string;
  /** "8 changes across 4 sites, newest first."; with a filter set, "3 of 8 changes match: opened." */
  /** Null when the account has no change at all: the empty sentence says so instead. */
  headline: string | null;
  /** The rail's new count in words; null while a filter is set or nothing is new. */
  newNote: string | null;
  /** The three filters, each with its name, in the order the page draws them. */
  filters: { name: string; links: FilterLinkView[] }[];
  filtersLabel: string;
  /** CC-23's rows, each naming its site, with its time of day and its one link. */
  rows: ChangesLogRowView[];
  /**
   * The head band (d1/research/v2-changes.html `.hl`): the latest check day's largest change, its
   * fix when one is open, and that day's changes by site. Null while the account has no change.
   * It is about the account, so a filter does not change it.
   */
  band: ChangesBandView | null;
  listTitle: string;
  /** The rows grouped by the day they happened, newest first, each day with what it holds. */
  days: { label: string; rows: ChangesLogRowView[] }[];
  /** Said when the site filter names no site of this account; it does not repeat the id. */
  notice: string | null;
  /** What the page says in place of the table; null when it has rows. */
  empty: string | null;
  tableLabel: string;
}

/**
 * A change as it stood at `now`. viewAt drops a change found after `now`, but a change found before
 * it can carry a notification sent after it; at `now` that notification has not gone out.
 */
export function asSentBy(c: Change, now: string): Change {
  return c.notified && instant(c.notified.sent_at) > instant(now) ? { ...c, notified: null } : c;
}

/** The account's changes at `now`, newest first; ties in the order of their ids. */
export function accountChanges(v: AccountView): Change[] {
  return listedChanges(v.d.changes)
    .map((c) => asSentBy(c, v.now))
    .sort((a, b) => instant(b.detected_at) - instant(a.detected_at) || a.id.localeCompare(b.id));
}

/**
 * One row of the log: a change, everything one site's first audit found (`findings`), or a re-check
 * that recorded no change (`quiet`, F-214).
 */
type LogEntry =
  | { change: Change; findings: number | null; quiet: null }
  | { change: null; findings: null; quiet: Check };

/**
 * A change row's pill in d1/research/v2-changes.html's kind names. Only the bare kind word is
 * renamed: a pill that says more ("reopened", a crawler block) keeps what it says.
 */
const withKindPill = (r: ChangeRowView): ChangeRowView =>
  !Object.hasOwn(COPY.kinds, r.kind) || r.pill.label !== r.kind
    ? r
    : { ...r, pill: { ...r.pill, label: COPY.kinds[r.kind as keyof typeof COPY.kinds] } };

const checkIdOf = (e: LogEntry) => (e.change ? e.change.check_id : e.quiet.id);
const timeOf = (e: LogEntry) => (e.change ? e.change.detected_at : e.quiet.finished_at!);

/**
 * The log's rows (F-100). What a site's first audit found was not a change: nothing came before it.
 * Its `opened` rows (no previous check) become one `baseline` row per check, where the newest of them
 * stood; any other row of a first check, such as a deploy audited, stays its own.
 */
function logEntries(changes: readonly Change[]): LogEntry[] {
  const found = new Map<string, Change[]>();
  const isFinding = (c: Change) => c.kind === 'opened' && c.previous_check_id === null;
  for (const c of changes) {
    if (isFinding(c)) found.set(c.check_id, [...(found.get(c.check_id) ?? []), c]);
  }
  const placed = new Set<string>();
  const entries: LogEntry[] = [];
  for (const c of changes) {
    if (!isFinding(c)) {
      entries.push({ change: c, findings: null, quiet: null });
    } else if (!placed.has(c.check_id)) {
      placed.add(c.check_id);
      const group = found.get(c.check_id)!;
      const change: Change = {
        ...c,
        id: `first-audit-${c.check_id}`,
        kind: 'baseline',
        fix_id: null,
        severity: null,
        grade_deltas: [],
        notified: group.find((g) => g.notified)?.notified ?? null,
      };
      entries.push({ change, findings: group.length, quiet: null });
    }
  }
  return entries;
}

/**
 * The log's entries with a row for each re-check that recorded no change (F-214): a finished or
 * partial check that has a check before it and no change row of its own. Newest first.
 */
function withQuietChecks(v: AccountView, changes: readonly Change[]): LogEntry[] {
  const found = new Set(changes.map((c) => c.check_id));
  const quiet: LogEntry[] = v.d.checks
    .filter(
      (c) =>
        (c.status === 'finished' || c.status === 'partial') &&
        c.previous_check_id !== null &&
        !found.has(c.id),
    )
    .map((c) => ({ change: null, findings: null, quiet: c }));
  // At one instant a change comes before a re-check, and entries of one kind keep their order:
  // changes by id (accountChanges), re-checks by check id.
  const rank = (e: LogEntry) => (e.change ? 0 : 1);
  const tie = (e: LogEntry) => (e.change ? '' : e.quiet.id);
  return [...logEntries(changes), ...quiet]
    .map((e, i) => ({ e, i }))
    .sort(
      (a, b) =>
        instant(timeOf(b.e)) - instant(timeOf(a.e)) ||
        rank(a.e) - rank(b.e) ||
        tie(a.e).localeCompare(tie(b.e)) ||
        a.i - b.i,
    )
    .map(({ e }) => e);
}

export function changesLogView(
  d: AccountDataset,
  viewer: Viewer,
  query: ChangesLogQuery,
  /** The page the filter links point at: `/changes`, or a preview's path. */
  base: string,
): ChangesLogView {
  const v = viewAt(d, viewer);
  const zone = v.account.timezone;
  const sites = [...v.d.sites].sort(
    (a, b) => instant(a.created_at) - instant(b.created_at) || a.id.localeCompare(b.id),
  );
  const hostOf = new Map(sites.map((s) => [s.id, s.host]));
  const siteOfCheck = new Map(v.d.checks.map((c) => [c.id, c.site_id]));
  const all = withQuietChecks(v, accountChanges(v));
  const site = query.site && hostOf.has(query.site) ? query.site : null;
  const kind = KIND_ORDER.find((k) => k === query.kind) ?? null;
  // The kinds the account's changes hold, and the one asked for even when none has it yet.
  const kinds = KIND_ORDER.filter((k) => k === kind || all.some((e) => e.change?.kind === k));
  const since = CHANGES_LOG_SINCE.find((s) => s.key === query.since) ?? CHANGES_LOG_SINCE[0];
  const set = { site, kind, since: since.key as SinceKey };

  const from = since.days === null ? null : instant(v.now) - since.days * DAY_MS;
  const shown = all
    .filter((e) => site === null || siteOfCheck.get(checkIdOf(e)) === site)
    // A re-check that recorded no change is not a change of any kind.
    .filter((e) => kind === null || e.change?.kind === kind)
    .filter((e) => from === null || instant(timeOf(e)) >= from);

  const clock = (ts: string) => `${dayDate(ts, zone)} ${hourMinuteZoned(ts, zone)}`;
  const fixOf = new Map(v.d.fixes.map((f) => [f.id, f]));
  const linkOf = (e: LogEntry): ChangesLogRowView['link'] =>
    e.change?.fix_id && e.findings === null && fixOf.has(e.change.fix_id)
      ? { label: COPY.openFix, href: auditHrefs(e.change.check_id).fix(e.change.fix_id) }
      : { label: COPY.openCheck, href: auditHref(checkIdOf(e)) };
  // The file's pill names the kind ("New problem"); a re-check that changed nothing keeps its own.
  const rowFor = (e: LogEntry): ChangesLogRowView => ({
    ...withKindPill(baseRow(e)),
    time: hourMinuteZoned(timeOf(e), zone),
    link: linkOf(e),
  });
  const baseRow = (e: LogEntry): ChangeRowView => {
    if (e.change === null) return quietRow(v, e.quiet, clock, hostOf.get(e.quiet.site_id)!);
    const { change: c, findings } = e;
    return {
      ...rowOf(
        c,
        findCheck(v.d, c.check_id),
        clock,
        firstSeenOf(v.d, c, clock),
        v.d.checks.find((x) => x.id === c.previous_check_id) ?? null,
        v.d.fix_events,
      ),
      ...(findings === null
        ? {}
        : {
            summary: COPY.firstAudit(findings),
            subject: null,
            where: COPY.firstAuditWhere,
            pages: null,
            effect: 'none',
            verdict: null,
            cause:
              resultChecks(v, siteOfCheck.get(c.check_id)!).length > 1
                ? COPY.firstAuditCauseLater
                : COPY.firstAuditCause,
            diff: [],
          }),
      site: hostOf.get(siteOfCheck.get(c.check_id)!)!,
    };
  };
  const rows = shown.map(rowFor);

  const href = (next: Partial<typeof set>) => {
    const q = { ...set, ...next };
    const params = new URLSearchParams();
    if (q.site) params.set('site', q.site);
    if (q.kind) params.set('kind', q.kind);
    if (q.since !== 'all') params.set('since', q.since);
    const s = params.toString();
    return s ? `${base}?${s}` : base;
  };
  const filtered = site !== null || kind !== null || since.days !== null;
  const named = [
    ...(site ? [hostOf.get(site)!] : []),
    ...(kind ? [COPY.kinds[kind].toLowerCase()] : []),
    ...(since.days !== null ? [since.label.toLowerCase()] : []),
  ];
  const fresh = newChanges(v).length;
  // A first audit is an entry in the log and not a change: the headline counts changes only.
  const changesShown = shown.filter((e) => e.change !== null && e.findings === null);
  const sitesChanged = new Set(changesShown.map((e) => siteOfCheck.get(checkIdOf(e)))).size;
  // With no change to show, the headline counts the sites audited: a clean first audit has no row.
  const audited = sites.map((s) => resultChecks(v, s.id).length).filter((n) => n > 0);
  const anyRechecked = audited.some((n) => n > 1);

  // ── the head band: the latest check day's largest change ──
  const isChange = (e: LogEntry) => e.change !== null && e.findings === null;
  const dayOf = (e: LogEntry) => dayDate(timeOf(e), zone);
  const latest = all.find(isChange);
  let band: ChangesBandView | null = null;
  if (latest) {
    const day = all.filter((e) => isChange(e) && dayOf(e) === dayOf(latest));
    const openFix = (e: LogEntry) =>
      e.change!.kind === 'opened' &&
      e.change!.fix_id !== null &&
      fixOf.get(e.change!.fix_id)?.status !== 'verified_resolved' &&
      fixOf.has(e.change!.fix_id);
    const moved = (e: LogEntry) =>
      Math.max(0, ...e.change!.grade_deltas.map((g) => Math.abs(g.to_score - g.from_score)));
    // An open problem leads; then the largest grade move; then the log's own order.
    const lead = day
      .map((e, i) => ({ e, i }))
      .sort(
        (a, b) =>
          Number(openFix(b.e)) - Number(openFix(a.e)) || moved(b.e) - moved(a.e) || a.i - b.i,
      )[0]!.e;
    const c = lead.change!;
    const ts = timeOf(lead);
    const bySite = sites
      .map((s) => ({ s, es: day.filter((e) => siteOfCheck.get(checkIdOf(e)) === s.id) }))
      .filter((x) => x.es.length > 0);
    const leadRow = rowFor(lead);
    band = {
      verdicts: leadRow.verdict ? [leadRow.verdict.verdict] : [],
      eyebrow: COPY.band.eyebrow(dayDateYear(ts, zone), instant(v.now) - instant(ts) < 7 * DAY_MS),
      title: COPY.band.sentence(leadRow.summary),
      lead: COPY.band.lead(weekdayLong(ts, zone), day.length, bySite.length),
      action: openFix(lead)
        ? { label: COPY.band.openFix(c.ua), href: auditHrefs(c.check_id).fix(c.fix_id!) }
        : null,
      facts: {
        title: COPY.band.factsTitle(dayOf(lead)),
        rows: bySite.map(({ s, es }) => ({
          label: s.host,
          value: COPY.band.changes(es.length),
          sub: KIND_ORDER.map((k) => [k, es.filter((e) => e.change!.kind === k).length] as const)
            .filter(([, n]) => n > 0)
            .map(([k, n]) => COPY.band.kindCount(k, n))
            .join(' · '),
        })),
      },
    };
  }

  // ── the list, by day ──
  const groups: { key: string; entries: LogEntry[]; rows: ChangesLogRowView[] }[] = [];
  shown.forEach((e, i) => {
    const key = dayOf(e);
    const last = groups.at(-1);
    if (last?.key === key) {
      last.entries.push(e);
      last.rows.push(rows[i]!);
    } else groups.push({ key, entries: [e], rows: [rows[i]!] });
  });
  const days = groups.map((g) => ({
    label: COPY.dayLabel(
      g.key,
      g.entries.filter(isChange).length,
      g.entries.filter((e) => e.change === null).length,
      g.entries.filter((e) => e.findings !== null).length,
    ),
    rows: g.rows,
  }));

  return {
    shell: accountShellView(v, 'Timeline', { role: readerRole(v) ?? 'developer' }),
    title: COPY.title,
    headline: filtered
      ? COPY.filtered(
          rows.length,
          all.length,
          named,
          all.some((e) => e.change === null || e.findings !== null),
        )
      : rows.length
        ? changesShown.length === 0
          ? anyRechecked
            ? COPY.firstAuditsNoChange(audited.length)
            : COPY.firstAuditsOnly(audited.length)
          : COPY.headline(changesShown.length, sitesChanged)
        : null,
    newNote: !filtered && fresh > 0 ? COPY.newNote(fresh) : null,
    filters: [
      {
        name: COPY.groups.site,
        links: [
          { label: COPY.allSites, href: href({ site: null }), current: site === null },
          ...sites.map((s) => ({
            label: s.host,
            href: href({ site: s.id }),
            current: site === s.id,
          })),
        ],
      },
      {
        name: COPY.groups.kind,
        links: [
          { label: COPY.allKinds, href: href({ kind: null }), current: kind === null },
          ...kinds.map((k) => ({
            label: COPY.kinds[k],
            href: href({ kind: k }),
            current: kind === k,
          })),
        ],
      },
      {
        name: COPY.groups.since,
        links: CHANGES_LOG_SINCE.map((s) => ({
          label: s.label,
          href: href({ since: s.key }),
          current: since.key === s.key,
        })),
      },
    ],
    filtersLabel: COPY.filtersLabel,
    rows,
    notice: query.site && site === null ? COPY.siteNotHere : null,
    empty: rows.length ? null : filtered ? COPY.noMatch : COPY.noChanges,
    tableLabel: COPY.table,
    band,
    listTitle: COPY.listTitle,
    days,
  };
}

/** A re-check that recorded no change, as a row (F-214): what ran, and what it was compared with. */
function quietRow(
  v: AccountView,
  check: Check,
  clock: (ts: string) => string,
  site: string,
): ChangeRowView {
  const previous = v.d.checks.find((c) => c.id === check.previous_check_id);
  const measured =
    previous !== undefined && everySectionMeasured(check) && everySectionMeasured(previous);
  const before = previous?.finished_at ? clock(previous.finished_at) : null;
  // Owner rule R3: a change is compared only where the job that measures it finished on both checks.
  const unfinished = unfinishedJobs(jobsOf(v.d, check));
  const partial = unfinished.length > 0;
  const nothing = unfinished.length === 2;
  return {
    key: `check-${check.id}`,
    site,
    when: clock(check.finished_at!),
    kind: 'checked',
    pill: { state: 'neutral', label: partial ? COPY.notCompared.pill(nothing) : COPY.quietPill },
    summary: partial
      ? COPY.notCompared.logSummary(TRIGGERS[check.trigger], nothing)
      : COPY.quiet(TRIGGERS[check.trigger], measured),
    subject: null,
    where: COPY.firstAuditWhere,
    pages: null,
    effect: 'none',
    verdict: null,
    cause: partial ? COPY.notCompared.read(unfinished, nothing) : COPY.quietCause(before),
    diff: [],
    told: 'nobody was notified',
  };
}
