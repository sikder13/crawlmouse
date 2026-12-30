/**
 * Every v2 email template, rendered from fixture data, for the development-only preview pages
 * (`/mail-preview/<slug>`, app/(v2-preview)/mail-preview) and the visual harness's mail baselines
 * (tests/visual/pages.ts `MAIL_PREVIEWS`), which each read this list. Adding a template's preview is
 * one entry here: a slug, a name, its kind and a render over fixture input. Nothing here reads a
 * database or the clock; the links read the deployment's mail origin (`mailOrigin()`, links.ts).
 */
import { PRO_YEARLY } from '../../../billing/prices';
import { ALERT_LABELS } from '../../copy/site';
import { textFrame } from '../layout';
import { fixture } from '../../fixtures';
import { dayDate } from '../../format';
import { packetPrompt } from '../../view/segment/fixes';
import { clientSectionsOf, withClientSections } from '../../reports/client-report-doc';
import { reportFileName } from '../../reports/file-name';
import type { ReportDoc } from '../../reports/generate';
import type { MailKind, RenderedMail } from '../types';
import { MAIL_PREVIEW_INDEX, type MailPreviewSlug } from './preview-index';
import { accountDelete, emailChangeConfirm, emailChangeNotice } from './account-links';
import { agencyPlusContact } from './agency-plus-contact';
import { alertTemplate } from './alert';
import { checkNotify } from './check-notify';
import { clientReport } from './client-report';
import { fixToDeveloper } from './fix-to-developer';
import { DIGEST_FIGURES, founderDigest, type DigestCounts } from './founder-digest';
import { founderEvent, founderOverflow } from './founder-event';
import { incidentAlertTemplate } from './incident-alert';
import { incidentRecoveryTemplate } from './incident-recovery';
import { reportConfirm } from './report-confirm';
import { seatInvite } from './seat-invite';
import { trialReminder } from './trial-reminder';
import { weeklyDigestTemplate, type DigestItem } from './weekly-digest';
import { weeklySummaryTemplate } from './weekly-summary';
import { yearlyRenewal } from './yearly-renewal';

export interface MailPreview {
  /** The page's path segment: `/mail-preview/<slug>`. */
  slug: string;
  name: string;
  kind: MailKind;
  /**
   * The message over fixture data. `unsubscribeUrl` replaces the stand-in footer link of alert and
   * summary mail: the owner's `.eml` samples (built outside the repository, through `send()` with real
   * `unsubscribeLinks`) pass it so a sample shows one token throughout; previews.test.ts holds it.
   */
  render(opts?: PreviewOptions): RenderedMail;
}

export interface PreviewOptions {
  unsubscribeUrl?: string;
  /** The site the incident alert, the recovery and the weekly digest name in place of their own. */
  host?: string;
}

/** Stand-in link tokens: the shape `issue_account_link` returns, minted by nothing. */
const TOKEN = 'PREVIEWtokenPREVIEWtokenPREVIEWtokenPREVIEW';
const RESTORE = 'RESTOREtokenRESTOREtokenRESTOREtokenRESTORE';
/** A stand-in pause token for a report schedule: the shape SQL mints, naming no schedule. */
const PAUSE = 'PAUSEtokenPAUSEtokenPAUSEtokenPAUSEtokenPAU';
/** A stand-in share link token: the shape a share link's has, naming no report. */
const SHARE = 'PREVIEWsharePREVIEWsha';
/** A stand-in agency name, for the mail an agency's account sends. */
const AGENCY = 'Summit Digital';
/** A stand-in unsubscribe page link: the shape `unsubscribeLinks` builds, signed by nothing. */
const UNSUBSCRIBE = 'https://crawlmouse.com/unsubscribe?t=PREVIEW.token';

const bad = () => fixture('bad-site');
const badHost = () => bad().sites[0]!.host;
const badCheck = () => bad().checks[0]!.id;
const badFix = () => bad().fixes.find((f) => f.packet !== null)!;
const badSite = () => bad().sites[0]!.id;
/** The site's changes, baselines left out: what a week's summary lists. */
const siteChanges = () =>
  bad().changes.filter((c) => c.site_id === badSite() && c.kind !== 'baseline');
/**
 * The site's check whose changes show every line an alert can carry: an opened change with a fix (the
 * fix link), a grade whose letter moved (the grade line) and more than one kind of where.
 */
const alertCheck = () =>
  bad().checks.find((ch) => {
    const cs = siteChanges().filter((c) => c.check_id === ch.id);
    return (
      cs.some((c) => c.kind === 'opened' && c.fix_id !== null) &&
      cs.some((c) => c.grade_deltas.some((d) => d.from_grade !== d.to_grade)) &&
      new Set(cs.map((c) => c.where)).size > 1
    );
  })!;
/** The days the fixture's changes fall on, so the summary's "from … to …" holds what it lists. */
const summaryWeek = () => {
  const days = siteChanges().map((c) => Date.parse(c.detected_at));
  const day = 86_400_000;
  return {
    since: new Date(Math.floor(Math.min(...days) / day) * day).toISOString(),
    until: new Date((Math.floor(Math.max(...days) / day) + 1) * day).toISOString(),
  };
};
/** A digest's figures: stand-in numbers, each figure's own. */
const digestCounts = (base: number): DigestCounts =>
  Object.fromEntries(DIGEST_FIGURES.map(([k], i) => [k, base + i])) as DigestCounts;
/** Stand-in account ids: the shape the console links, naming no account. */
const ACCOUNT_ID = (n: number) => `a0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** What one alert lists: that check's changes. */
const alertChanges = () => siteChanges().filter((c) => c.check_id === alertCheck().id);
/**
 * A client report as R-1 makes it, over the fixture's first check that verified a fix and the check
 * before it: the summary, the fixes shipped between them and the grade trend, built by
 * client-report-doc.ts from the fixture's records. The title, lines and closing line are stand-ins
 * over that site and day; no report generator wrote them. The PDF is a stand-in named as
 * `reportFileName` names one, with no bytes: a preview shows the message, not the file.
 */
const clientReportSample = () => {
  const d = bad();
  const later = d.checks.find(
    (c) =>
      c.previous_check_id !== null &&
      d.fix_events.some((e) => e.kind === 'verified' && e.check_id === c.id),
  )!;
  const earlier = d.checks.find((c) => c.id === later.previous_check_id)!;
  const site = d.sites.find((s) => s.id === later.site_id)!;
  const day = dayDate(later.finished_at!, 'UTC');
  const doc: ReportDoc = withClientSections(
    {
      title: `Report for ${site.host}`,
      lines: [site.host, `Checked ${day}`],
      sections: [],
      notMeasured: [],
      footer: { text: `Checked with Crawlmouse · ${day}`, href: 'https://crawlmouse.com/' },
    },
    d,
    later.id,
    earlier.id,
  );
  return {
    host: site.host,
    headline: doc.title,
    lines: doc.lines,
    footer: doc.footer.text,
    sections: clientSectionsOf(doc),
    attachment: {
      filename: reportFileName({
        host: site.host,
        createdAt: later.finished_at!,
        kind: 'client_report',
        format: 'pdf',
      }),
      content: new Uint8Array(0),
    },
  };
};

/** A stand-in incident id: the shape the incident page is linked by, naming no incident. */
const INCIDENT_ID = 'd0000000-0000-4000-8000-000000000001';
const INCIDENT_HOST = 'example-outfitter.com';
/** One incident, as its alert and its recovery tell it: robots.txt blocks a crawler. */
const incidentSample = (opts?: PreviewOptions) => {
  const host = opts?.host ?? INCIDENT_HOST;
  return {
    host,
    incidentId: INCIDENT_ID,
    what: { condition: 'block', crawler: 'ChatGPT search' },
    openedAt: '2026-10-30T10:02:00.000Z',
    parts: {
      what_changed: 'robots.txt now blocks OAI-SearchBot',
      where: `https://${host}/robots.txt`,
      likely_cause: 'A new robots.txt rule for OAI-SearchBot',
      next_step: 'Allow OAI-SearchBot in robots.txt',
      what_tested: 'Read robots.txt twice, 2 minutes apart',
    },
    unsubscribeUrl: opts?.unsubscribeUrl ?? UNSUBSCRIBE,
  } as const;
};
/** What the daily watch saw in the digest's week: a page's change and a grade's. */
const digestItems = (host: string): DigestItem[] => [
  {
    seenAt: '2026-10-28T10:00:00.000Z',
    parts: {
      what_changed: 'The page title is now empty',
      where: `https://${host}/products`,
      likely_cause: 'A change to the products template',
      next_step: 'Put the title back in the products template',
      what_tested: 'Read the page and compared it with the day before',
    },
    source: 'daily_look',
  },
  {
    seenAt: '2026-10-26T10:00:00.000Z',
    parts: {
      what_changed: 'The AI readability grade moved from B to C',
      where: 'Product pages',
      likely_cause: 'Product descriptions now load with JavaScript',
      next_step: 'Send the descriptions in the page’s HTML',
      what_tested: 'Read the watched pages without JavaScript',
    },
    source: 'daily_look',
  },
];

const RENDERS: Record<MailPreviewSlug, (opts?: PreviewOptions) => RenderedMail> = {
  'check-notify': () => checkNotify({ host: badHost(), checkId: badCheck(), outcome: 'finished' }),
  'check-notify-failed': () =>
    checkNotify({ host: badHost(), checkId: badCheck(), outcome: 'failed' }),
  'fix-to-developer': () => {
    const fix = badFix();
    return fixToDeveloper({
      host: badHost(),
      fixTitle: fix.title,
      packet: packetPrompt(fix, fix.packet!),
    });
  },
  'trial-reminder': () =>
    trialReminder({
      plan: 'pro',
      variant: 'no_card',
      endsAt: '2026-11-08T02:41:00.000Z',
      timezone: 'America/Indiana/Indianapolis',
    }),
  'trial-reminder-card': () =>
    trialReminder({
      plan: 'agency',
      variant: 'card_required',
      endsAt: '2026-11-08T02:41:00.000Z',
      timezone: 'America/Indiana/Indianapolis',
    }),
  'email-change-confirm': () => emailChangeConfirm({ token: TOKEN }),
  'email-change-notice': () => emailChangeNotice({ token: TOKEN }),
  'account-delete': () => accountDelete({ confirmToken: TOKEN, restoreToken: RESTORE }),
  alert: (opts) =>
    alertTemplate({
      host: badHost(),
      checkId: alertCheck().id,
      checkedAt: alertCheck().finished_at ?? '2026-11-09T06:00:00.000Z',
      zone: 'America/Indiana/Indianapolis',
      changes: alertChanges(),
      // The preview's changes are the scheduled check's, sent for the catch-all rule.
      rules: [ALERT_LABELS.any_change(null)],
      unsubscribeUrl: opts?.unsubscribeUrl ?? UNSUBSCRIBE,
    }),
  'weekly-summary': (opts) =>
    weeklySummaryTemplate({
      ...summaryWeek(),
      zone: 'America/Indiana/Indianapolis',
      sites: [{ siteId: badSite(), host: badHost(), changes: siteChanges() }],
      unsubscribeUrl: opts?.unsubscribeUrl ?? UNSUBSCRIBE,
    }),
  'agency-plus-contact': () =>
    agencyPlusContact({
      email: 'ops@summit-digital.example',
      sites: 40,
      note: 'We look after 40 client sites, most on WordPress.\nWe would want SSO for our team.',
    }),
  'seat-invite': () => seatInvite({ token: TOKEN, accountName: AGENCY, role: 'account_manager' }),
  'seat-invite-unnamed': () => seatInvite({ token: TOKEN, accountName: null, role: 'developer' }),
  'report-confirm': () =>
    reportConfirm({ token: TOKEN, declineToken: PAUSE, agencyName: AGENCY, host: badHost() }),
  'client-report': () =>
    clientReport({
      agencyName: AGENCY,
      ...clientReportSample(),
      shareToken: SHARE,
      pauseToken: PAUSE,
    }),
  'founder-event': () =>
    founderEvent({
      kind: 'payment',
      internal: false,
      accountId: ACCOUNT_ID(1),
      plan: 'pro',
      payment: 'first',
      amount: { minor: 1900, currency: 'usd', status: 'paid' },
      host: badHost(),
      ownerEmail: ['owner', 'shop.example'].join('@'),
      occurredAt: '2026-11-13T14:59:00.000Z',
    }),
  'founder-overflow': () =>
    founderOverflow({
      total: 4,
      rows: [
        { kind: 'signup', accountId: ACCOUNT_ID(2), internal: false },
        { kind: 'trial_started', accountId: ACCOUNT_ID(3), internal: false },
        { kind: 'signup', accountId: ACCOUNT_ID(4), internal: true },
      ],
    }),
  'founder-digest-daily': () =>
    founderDigest({ variant: 'daily', date: '2026-11-12', counts: digestCounts(1) }),
  'founder-digest-weekly': () =>
    founderDigest({
      variant: 'weekly',
      monday: '2026-11-02',
      week: digestCounts(7),
      previous: digestCounts(5),
    }),
  'yearly-renewal': () =>
    yearlyRenewal({
      plan: 'pro',
      renewsAt: '2026-12-08T02:41:00.000Z',
      timezone: 'America/Indiana/Indianapolis',
      amount: PRO_YEARLY,
    }),
  'incident-alert': (opts) =>
    incidentAlertTemplate({
      ...incidentSample(opts),
      level: 'urgent',
      zone: 'America/Indiana/Indianapolis',
      source: 'hourly_robots_read',
    }),
  'incident-recovery': (opts) =>
    incidentRecoveryTemplate({
      ...incidentSample(opts),
      recoveredAt: '2026-10-30T13:14:30.000Z',
    }),
  'weekly-digest': (opts) => {
    const host = opts?.host ?? INCIDENT_HOST;
    return weeklyDigestTemplate({
      since: '2026-10-23T13:00:00.000Z',
      until: '2026-10-30T13:00:00.000Z',
      zone: 'America/Indiana/Indianapolis',
      sites: [{ siteId: badSite(), host, items: digestItems(host) }],
      unsubscribeUrl: opts?.unsubscribeUrl ?? UNSUBSCRIBE,
    });
  },
};

// The text part framed as `buildOutgoing` frames it, so a preview shows what is sent.
export const MAIL_PREVIEWS: readonly MailPreview[] = MAIL_PREVIEW_INDEX.map((p) => ({
  ...p,
  render: (opts?: PreviewOptions) => {
    const mail = RENDERS[p.slug](opts);
    return { ...mail, text: textFrame(mail.text) };
  },
}));

export const mailPreview = (slug: string): MailPreview | undefined =>
  MAIL_PREVIEWS.find((p) => p.slug === slug);
