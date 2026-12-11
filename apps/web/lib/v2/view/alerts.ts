/**
 * Alerts (Final-Alerts) as data. "Fired" is computed from `changes[].notified` (D4): one row per
 * change that was notified by `now`, grouped into one message per site per check, with the channels
 * and Slack channel the change records. "Where alerts go" reads the account's address, its
 * change-note preference (the field Settings shows) and its Slack integration; the rules are the
 * account's `alert_rules`. Every count a sentence states is the length of a list built here.
 */
import { ALL_SHOWN, COMING_SOON, isSoon, ruleSoon, type Features } from '../features';
import { instant, type Change, type Verdict } from '@crawlmouse/types/v2';
import { ALERTS_SENDER } from '../../auth/constants';
import type { SlackFailure } from '../account/slack-failure';
import { ALERTS_COPY as COPY, ALERT_PILLS, GRADE_SHORT } from '../copy/alerts';
import { slackFailureReason } from '../copy/integrations';
import { TRIAL_DAYS } from '../copy/account';
import { ALERT_LABELS } from '../copy/site';
import { findCheck } from '../fixtures';
import {
  dayDate,
  dayDateYear,
  dayMonth,
  hourMinuteZoned,
  weekday,
  weekdayTimeZoned,
} from '../format';
import type { EvidenceRow } from './dashboard-pro';
import {
  primarySite,
  primarySites,
  readerRole,
  resultChecks,
  viewAt,
  type AccountDataset,
  type Viewer,
} from './account';
import { roleMay } from '../agency/guard';
import { action, type ActionView } from './account-actions';
import { accountShellView, type ShellView } from './account-shell';
import { accountChanges } from './changes-log';
import { PILL, GRADES } from './segment/changes';
import { routeAction } from './settings';

type PillState = (typeof PILL)[keyof typeof PILL] | 'warn';

/**
 * The verdicts "blocked" names (FACTS I2), the ones the crawler rule fires on: the pair CC-26's
 * site view names for the same rule.
 */
const BLOCKING_VERDICTS: Verdict[] = ['disallowed_by_robots', 'blocked_by_ua_rule'];

export interface FiredRowView {
  key: string;
  /** When it was sent, in the account's zone. */
  when: string;
  site: string;
  pill: { state: PillState; label: string };
  what: string;
  /** "email, #seo": the channels, Slack by its channel. */
  to: string;
  /** The change's own sentence, for the page's head when this row leads it. */
  summary: string;
  /** The check that found it. */
  open: ActionView;
  /** A row about the problem the header's action fixes: its Open is drawn as a button, not quiet. */
  lead: boolean;
  /** The crawler's verdict at that check, for a change about one crawler (it vouches "blocked"). */
  verdicts: Verdict[];
}

/** One message: the rows a site's check sent together. */
export interface MessageView {
  siteId: string;
  checkId: string;
  host: string;
  sentAt: string;
  email: boolean;
  slack: boolean;
  rows: FiredRowView[];
  /** The rows the email carried: a message's Slack-only rows are not in its email. */
  emailRows: number;
  /** The Slack channel it went to, when it went to Slack. */
  slackChannel: string | null;
  /** "Fri 30 Oct 06:03 EDT · example-outfitter.com · to email and Slack #seo". */
  label: string;
}

/**
 * The head band (d1/research/v2-alerts.html `.hl`): the newest alert, what it said, where it went,
 * and the fix of the problem it named while that fix is open. Null until an alert has been sent.
 */
export interface AlertsBandView {
  /** The verdicts of a blocked crawler the title names (FACTS I2). */
  verdicts: Verdict[];
  eyebrow: string;
  title: string;
  lead: string;
  action: ActionView | null;
  facts: { title: string; rows: EvidenceRow[] };
}

export interface ChannelRowView {
  label: string;
  value: string;
  /** The value is data (an address, a workspace), set in the data face; prose is not. */
  data: boolean;
  state: { state: 'ok' | 'neutral' | 'bad'; label: string } | null;
  action: ActionView | null;
}

export interface RuleRowView {
  key: string;
  label: string;
  /** Its feature is marked coming: the rule is off, has no switch, and carries the mark. */
  soon: boolean;
  /** The verdicts the rule fires on, for the crawler rule; none otherwise. */
  verdicts: Verdict[];
  on: boolean;
  /** The switch, for a reader whose role may edit the account's alerts; null for one who reads them. */
  toggle: ActionView | null;
  /** The rule's state in words, shown where there is no switch. */
  state: string;
}

export interface AlertsView {
  shell: ShellView;
  band: AlertsBandView | null;
  /** `verdicts`: those of the open blocks the line names. */
  header: { title: string; line: string; verdicts: Verdict[]; actions: ActionView[] };
  fired: {
    title: string;
    sub: string;
    rows: FiredRowView[];
    messages: MessageView[];
    foot: string | null;
    empty: string | null;
  };
  channels: { title: string; rows: ChannelRowView[]; foot: string };
  rules: { title: string; rows: RuleRowView[]; foot: string | null; empty: string | null };
}

const at = (ts: string) => instant(ts);

export function alertsView(
  d: AccountDataset,
  viewer: Viewer,
  features: Features = ALL_SHOWN,
  /** The last alert to the current webhook, when it failed (`account/slack-failure.ts`). */
  slackFailure: SlackFailure | null = null,
): AlertsView {
  const v = viewAt(d, viewer);
  const zone = v.account.timezone;
  const when = (ts: string) => `${dayDate(ts, zone)} ${hourMinuteZoned(ts, zone)}`;
  const siteOf = new Map(v.d.sites.map((s) => [s.id, s]));
  const siteOfCheck = (checkId: string) => siteOf.get(findCheck(v.d, checkId).site_id)!;
  const changes = accountChanges(v); // notifications not yet sent at `now` are dropped here
  const sent = changes.filter((c): c is Change & { notified: NonNullable<Change['notified']> } =>
    Boolean(c.notified),
  );

  // The sent problems whose fix is still open: the header names them and opens the first.
  const openFixes = new Set(
    v.d.fixes.filter((f) => f.status !== 'verified_resolved').map((f) => f.id),
  );
  const open = sent.filter((c) => c.kind === 'opened' && c.fix_id && openFixes.has(c.fix_id));
  const openIds = new Set(open.map((c) => c.id));

  const verdictsOf = (c: Change): Verdict[] => {
    const crawler = c.ua
      ? findCheck(v.d, c.check_id).crawlers.find((x) => x.ua === c.ua)
      : undefined;
    return crawler ? [crawler.verdict] : [];
  };

  const what = (c: Change): string => {
    const check = findCheck(v.d, c.check_id);
    const host = siteOfCheck(c.check_id).host;
    const pages =
      c.pages_affected === check.coverage?.pages_crawled
        ? COPY.allPages
        : COPY.pages(c.pages_affected);
    const cause = c.cause?.changed_at
      ? COPY.causeChanged(c.where, weekdayTimeZoned(c.cause.changed_at, zone))
      : null;
    if (c.subject === 'crawler_access' && c.ua)
      return [`${c.ua}, ${pages}`, cause].filter(Boolean).join(' · ');
    if (c.subject === 'grade')
      return c.grade_deltas
        .map(
          (g) => `${GRADES[g.grade]} ${g.from_grade} ${g.from_score} → ${g.to_grade} ${g.to_score}`,
        )
        .join(', ');
    const deltas = c.grade_deltas.map((g) => {
      const n = g.to_score - g.from_score;
      return `${GRADE_SHORT[g.grade]} ${n >= 0 ? '+' : '−'}${Math.abs(n)}`;
    });
    if (c.subject === 'deploy' && !deltas.length) return COPY.noGradeChange;
    // The summary may begin with the site's host, which the Site column already shows.
    const prefix = `${host}: `;
    const summary = c.summary.startsWith(prefix) ? c.summary.replace(prefix, '') : c.summary;
    return [summary, ...deltas].join(' · ');
  };

  const pillOf = (c: Change): FiredRowView['pill'] => {
    const label = ALERT_PILLS[c.kind]?.[c.subject] ?? c.kind;
    // A block is drawn ■ whatever its severity (DESIGN-LOCK rule 7: the square is "blocked"); any
    // other change opened keeps the shape its severity gives it.
    if (c.kind === 'opened' && c.subject === 'crawler_access') return { label, state: 'bad' };
    if (c.kind === 'opened') {
      return {
        label,
        state: c.severity === 'warn' ? 'warn' : c.severity === 'info' ? 'neutral' : 'bad',
      };
    }
    if (c.subject === 'grade') {
      const fell = c.grade_deltas.some((g) => g.to_score < g.from_score);
      return { label, state: fell ? 'bad' : 'ok' };
    }
    if (c.subject === 'deploy') return { label, state: 'ok' };
    return { label, state: PILL[c.kind] };
  };

  const rowOf = (c: (typeof sent)[number]): FiredRowView => {
    const site = siteOfCheck(c.check_id);
    const n = c.notified;
    return {
      key: c.id,
      when: when(n.sent_at),
      site: site.host,
      pill: pillOf(c),
      what: what(c),
      summary: c.summary,
      to: n.channels
        .map((ch) => (ch === 'email' ? COPY.email.toLowerCase() : (n.slack_channel ?? COPY.slack)))
        .join(', '),
      lead: openIds.has(c.id),
      verdicts: verdictsOf(c),
      open: action(
        'openAudit',
        COPY.openAction,
        { checkId: c.check_id },
        { context: `${pillOf(c).label}: ${what(c)}` },
      ),
    };
  };

  // Messages: one per site per check, newest sent first; within a send, sites in the order they
  // were added, then rows by id.
  const byKey = new Map<string, MessageView>();
  for (const c of sent) {
    const site = siteOfCheck(c.check_id);
    const key = `${site.id} ${c.check_id}`;
    const m =
      byKey.get(key) ??
      byKey
        .set(key, {
          siteId: site.id,
          checkId: c.check_id,
          host: site.host,
          sentAt: c.notified.sent_at,
          email: false,
          slack: false,
          rows: [],
          emailRows: 0,
          slackChannel: null,
          label: '',
        })
        .get(key)!;
    m.email ||= c.notified.channels.includes('email');
    m.slack ||= c.notified.channels.includes('slack');
    if (c.notified.channels.includes('email')) m.emailRows += 1;
    if (c.notified.channels.includes('slack')) m.slackChannel ??= c.notified.slack_channel ?? null;
    if (at(c.notified.sent_at) > at(m.sentAt)) m.sentAt = c.notified.sent_at;
    m.rows.push(rowOf(c));
  }
  const order = (siteId: string) => at(siteOf.get(siteId)!.created_at);
  const toWords = (m: MessageView, your = false) =>
    COPY.toWords(m.email, m.slack ? (m.slackChannel ?? '') : null, your);
  const messages = [...byKey.values()]
    .map((m) => ({
      ...m,
      rows: [...m.rows].sort((a, b) => a.key.localeCompare(b.key)),
      label: COPY.messageLabel(when(m.sentAt), m.host, toWords(m)),
    }))
    .sort((a, b) => at(b.sentAt) - at(a.sentAt) || order(a.siteId) - order(b.siteId));
  const rows = messages.flatMap((m) => m.rows);

  // ── the header ──
  const emails = messages.filter((m) => m.email);
  const since = dayMonth(v.account.state_history[0]!.since, zone);
  const openNames = open.map((c) => (c.ua ? COPY.blocked(c.ua) : c.summary));
  const line = emails.length
    ? [
        COPY.headline(emails.length, since, when(emails[0]!.sentAt)),
        ...(open.length ? [COPY.open(openNames)] : []),
      ].join(' · ')
    : messages.length
      ? COPY.slackOnly(since, messages.length, when(messages[0]!.sentAt))
      : COPY.nothingSent;
  const first = open[0];
  const actions = first
    ? [
        action(
          'packet',
          COPY.openFix(first.ua ?? first.summary),
          { checkId: first.check_id, fixId: first.fix_id! },
          { primary: true },
        ),
      ]
    : [];

  // ── the footnote, built from the messages ──
  const emailClauses = [...new Set(emails.map((m) => m.sentAt))].map((t) =>
    COPY.emailsAt(
      weekdayTimeZoned(t, zone),
      emails.filter((m) => m.sentAt === t).map((m) => COPY.emailFor(m.host, m.emailRows)),
    ),
  );
  const slackOnly = messages
    .filter((m) => m.slack && !m.email)
    .map((m) => {
      const site = siteOf.get(m.siteId)!;
      const deploy = findCheck(v.d, m.checkId).trigger === 'deploy';
      return COPY.slackFor(
        deploy
          ? site.staging_of_site_id
            ? COPY.stagingDeploy
            : COPY.deploy
          : COPY.siteAlert(site.host),
      );
    });

  // The account's rules are edited by the roles `seat_may('edit_account_alerts')` allows.
  const canEdit = roleMay(readerRole(v) ?? 'developer', 'edit_account_alerts');

  // ── where alerts go ──
  const slack = v.account.integrations.find((i) => i.kind === 'slack');
  const trial = v.account.state === 'pro_trial' || v.account.state === 'agency_trial';
  const primary = primarySites(v).length ? primarySite(v) : null;
  // A failed last alert is said on the line every seat reads, by its cause and with no address.
  const slackDown = Boolean(
    v.gates.slack && slack?.connected && slackFailure && !isSoon(features, 'slack'),
  );
  const channels: ChannelRowView[] = [
    {
      label: COPY.email,
      value: v.account.email,
      data: true,
      state: v.account.email_prefs.change_notes
        ? { state: 'ok', label: COPY.on }
        : { state: 'neutral', label: COPY.off },
      action: null,
    },
    {
      label: COPY.slack,
      value: !v.gates.slack
        ? COPY.slackOnPro
        : slackDown
          ? COPY.slackFailed(slackFailureReason(slackFailure!.code))
          : slack?.connected
            ? (slack.label ?? COPY.slack)
            : isSoon(features, 'slack')
              ? COMING_SOON
              : COPY.slackNotConnected,
      data: Boolean(v.gates.slack && slack?.connected && slack.label && !slackDown),
      state: slackDown
        ? { state: 'bad', label: COPY.failed }
        : v.gates.slack && slack?.connected
          ? { state: 'ok', label: COPY.on }
          : { state: 'neutral', label: COPY.off },
      action: null,
    },
    {
      label: COPY.slackSettings,
      // Integrations is a 404 for a role that may not edit the account's alerts.
      value: canEdit ? COPY.slackSettingsValue : COPY.slackSettingsOwner,
      data: false,
      state: null,
      action: canEdit ? action('integrations', COPY.openIntegrations) : null,
    },
    {
      label: COPY.alertsPerSite,
      value: COPY.alertsPerSiteValue,
      data: false,
      state: null,
      action: primary ? action('sitePage', COPY.openSite, { id: primary.id }) : null,
    },
  ];

  // ── the rules ──
  const rules = v.d.alert_rules.filter((r) => r.site_id === null);
  const soonRule = (r: (typeof rules)[number]) => ruleSoon(r.kind, features);
  const off = rules.filter((r) => !r.enabled && !soonRule(r));
  const label = (r: (typeof rules)[number]) => ALERT_LABELS[r.kind](r.threshold_points);
  // What the off rule would have sent: content changes that each site's latest check found against
  // the one before, which no message carried.
  const latest = new Set(v.d.sites.flatMap((s) => resultChecks(v, s.id).at(-1)?.id ?? []));
  const unsent = off.some((r) => r.kind === 'any_change')
    ? changes.filter(
        (c) =>
          !c.notified &&
          c.previous_check_id !== null &&
          c.subject === 'content' &&
          latest.has(c.check_id),
      )
    : [];
  const quiet = off.length
    ? [
        off.length === 1 && off[0] === rules.at(-1)
          ? COPY.quietLast
          : COPY.quietNamed(off.map(label)),
        ...unsent.map((c) => COPY.unsent(weekday(c.detected_at, zone), c.summary)),
      ]
    : [];

  // ── the head band: the newest alert ──
  const newest = messages[0];
  let band: AlertsBandView | null = null;
  if (newest) {
    const leadRow = newest.rows.find((r) => r.lead) ?? newest.rows[0]!;
    const kinds = new Map<string, number>();
    for (const r of newest.rows) kinds.set(r.pill.label, (kinds.get(r.pill.label) ?? 0) + 1);
    band = {
      verdicts: leadRow.verdicts,
      eyebrow: `${dayDateYear(newest.sentAt, zone)} · ${hourMinuteZoned(newest.sentAt, zone)}`,
      title: COPY.band.title(leadRow.summary),
      lead: COPY.band.lead(toWords(newest, true), leadRow.lead),
      action: leadRow.lead ? (actions[0] ?? null) : null,
      facts: {
        title: COPY.band.factsTitle,
        rows: [
          { label: COPY.band.to, value: toWords(newest), note: null },
          { label: COPY.band.site, value: newest.host, note: null },
          {
            label: COPY.band.carried,
            value: COPY.band.changes(newest.rows.length),
            note: [...kinds].map(([k, n]) => (n > 1 ? `${k} ×${n}` : k)).join(', '),
          },
        ],
      },
    };
  }

  return {
    shell: accountShellView(v, 'Alerts', { role: readerRole(v) ?? 'developer' }),
    band,
    header: { title: COPY.title, line, verdicts: [...new Set(open.flatMap(verdictsOf))], actions },
    fired: {
      title: COPY.firedTitle,
      sub: COPY.firedSub(ALERTS_SENDER),
      rows,
      messages,
      foot: messages.length ? COPY.firedFoot(emailClauses, slackOnly) : null,
      empty: messages.length ? null : COPY.firedEmpty,
    },
    channels: {
      title: COPY.channelsTitle,
      rows: channels,
      foot: [COPY.slackIsPro, trial ? COPY.trialFoot(TRIAL_DAYS) : COPY.freeFoot].join(' '),
    },
    rules: {
      title: COPY.rulesTitle,
      rows: rules.map((r) => ({
        key: r.id,
        label: label(r),
        verdicts: r.kind === 'crawler_blocked' ? BLOCKING_VERDICTS : [],
        soon: soonRule(r),
        on: r.enabled && !soonRule(r),
        toggle:
          canEdit && !soonRule(r)
            ? routeAction('accountAlertRules', label(r), {}, { fields: { rule: r.id } })
            : null,
        state: soonRule(r) ? COMING_SOON : r.enabled ? COPY.on : COPY.off,
      })),
      foot: rules.length ? [COPY.override, ...quiet].join(' ') : null,
      empty: rules.length ? null : COPY.rulesEmpty,
    },
  };
}
