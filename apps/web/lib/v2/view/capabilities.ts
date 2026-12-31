/**
 * The table of every capability the pages that sell name (For agencies, Pricing and the Agency trial
 * page), with whether it is on main and the proof of it. The proof rules are described at the top of
 * `agencies.ts`, which re-exports everything here.
 *
 * This module imports one constant at run time, from a file that imports nothing, so a module that
 * needs only the table (the dashboard) does not pull in what `agencies.ts` builds its page from: the
 * fixtures, the recordings and the snapshot builder (`dashboard-imports.test.ts`).
 */
import { RENEWAL_REMINDER_DAYS } from '../../billing/renewal-days';
import type { RiskFeature } from '../../feature-switch';

export type CapabilityKey =
  | 'free_audit'
  | 'sites'
  | 'agency_trial'
  | 'cancel'
  | 'seats'
  | 'competitors'
  | 'weekly_checks'
  | 'change_emails'
  | 'client_report_page'
  | 'sender_address'
  | 'one_pagers'
  | 'client_reports'
  | 'client_matrix'
  | 'fix_packets'
  | 'slack_alerts'
  | 'ai_letter'
  | 'exports'
  | 'staging'
  | 'renders'
  | 'trial_reminder'
  | 'renewal_reminders'
  | 'agency_plus_reply'
  | 'agency_workspace'
  | 'daily_watch'
  | 'watched_pages'
  | 'timeline'
  | 'incidents'
  | 'webhooks'
  | 'proof_reports'
  | 'today_board'
  | 'client_routing'
  | 'observed_crawlers'
  | 'evidence_condensed';

/** Paths are from the repository root. */
export type Proof =
  /** Built: the file that does it. */
  | { kind: 'exists'; path: string }
  /** Coming: the file or folder the step that builds it adds; absent today. */
  | { kind: 'absent'; path: string }
  /** Coming: a file whose text says it is not done. */
  | { kind: 'holds'; path: string; text: string }
  /**
   * Coming: no source file under `dirs` (tests, test support and this file aside) holds `text`, a
   * string or a pattern.
   */
  | { kind: 'nowhere'; dirs: readonly string[]; text: string | RegExp }
  /** Coming: each of these proofs holds, so the first of them to fail flips the row. */
  | { kind: 'all'; of: readonly Proof[] };

export interface Capability {
  status: 'built' | 'coming';
  /**
   * The Goal 1 switch names that hide it while unproven (`lib/feature-switch.ts`): one name, or a
   * list, any of which hides it.
   */
  risk?: RiskFeature | readonly RiskFeature[];
  /** What it is, in a sentence. */
  what: string;
  proof: Proof;
  /**
   * What names it in the page's text, so a mention outside the copy that carries its key is found
   * (`__tests__/helpers/capability-sweep.ts`). Required of a coming capability, and of one a switch
   * can mark coming (`risk`): the sweep reads it whenever the capability is coming on the page.
   */
  named?: RegExp;
}

/** Where a coming capability's code would be: the app, its jobs and the crawl worker. */
const SOURCE_DIRS = ['apps/web/lib', 'apps/web/app', 'inngest', 'packages/worker/src'] as const;

/** Where v2 mail templates live (CC-28's folder), one file per kind of email. */
const MAIL_TEMPLATES = 'apps/web/lib/v2/mail/templates';

export const CAPABILITIES: Readonly<Record<CapabilityKey, Capability>> = {
  free_audit: {
    status: 'built',
    what: 'An audit of any public site, free and without an account (POST /api/checks).',
    proof: { kind: 'exists', path: 'apps/web/app/api/checks/route.ts' },
  },
  sites: {
    status: 'built',
    what: "Adding sites up to the plan's limit (POST /api/sites, the site limit from GATES).",
    proof: { kind: 'exists', path: 'apps/web/app/api/sites/route.ts' },
  },
  agency_trial: {
    status: 'built',
    what: 'The 14-day Agency trial with the card taken at Checkout, consent recorded (CC-03, CC-29).',
    proof: { kind: 'exists', path: 'apps/web/app/api/agency-trial/route.ts' },
  },
  cancel: {
    status: 'built',
    what: 'Cancelling the plan from Settings (CC-03).',
    proof: { kind: 'exists', path: 'apps/web/app/api/billing/cancel/route.ts' },
  },
  seats: {
    status: 'built',
    what: 'Inviting people to seats beyond the owner, by email, with a role and the clients a seat covers (POST /api/seats, CC-31).',
    proof: { kind: 'exists', path: 'apps/web/app/api/seats/route.ts' },
  },
  competitors: {
    status: 'built',
    risk: 'competitors',
    what: 'Auditing the competitors a site names and comparing them on Signals, up to the plan’s number (lib/v2/competitors; row 18).',
    proof: { kind: 'exists', path: 'apps/web/lib/v2/competitors/functions.ts' },
    named: /\bcompetitors?\b/i,
  },
  weekly_checks: {
    status: 'built',
    what: 'Checks on a schedule: weekly on Pro and Agency, monthly on Free’s one site (CC-28’s scheduler, `claim_due_sites`).',
    proof: { kind: 'exists', path: 'apps/web/lib/v2/monitor/schedule.ts' },
  },
  change_emails: {
    status: 'built',
    what: 'The email when a check finds a change, per the rules under Alerts: CC-28’s alert.',
    proof: { kind: 'exists', path: `${MAIL_TEMPLATES}/alert.ts` },
  },
  client_report_page: {
    status: 'coming',
    // Row 24 names the client page and row 25 the agency's domain; this names both.
    risk: ['agency_white_label', 'agency_domain'],
    what: 'Reports and the client report page under your own name: on your domain, with your logo. The report a client opens is on our domain, names no agency and shows no logo.',
    // CC-31 built the report a client opens (`/s/<token>`), on our domain and with no logo: what
    // the client is shown is drawn here, and nothing here reads a logo.
    proof: {
      kind: 'nowhere',
      dirs: ['apps/web/app/s', 'apps/web/components/v2/screens/proof'],
      text: /logo/i,
    },
    named:
      /client report page|on your domain|your logo|under Branding|under (?:your|their) (?:own )?name|shown on client reports/i,
  },
  sender_address: {
    status: 'coming',
    risk: 'agency_domain',
    what: 'Emails from your own address, with its records verified in Settings: every v2 email is sent from one address of ours.',
    proof: {
      kind: 'holds',
      path: 'apps/web/lib/v2/mail/headers.ts',
      text: 'export const MAIL_FROM = `Crawlmouse <${ALERTS_SENDER}>`;',
    },
    named: /your address|sender address|\bDKIM\b/i,
  },
  one_pagers: {
    status: 'coming',
    risk: 'agency_white_label',
    what: 'The branded one-pager made from an audit: the report generator makes five kinds, and the one-pager is not one of them.',
    proof: {
      kind: 'holds',
      path: 'apps/web/lib/v2/reports/generate-run.ts',
      text: "kind: z.enum(['audit_pdf', 'compare', 'raw_export', 'client_report', 'proof_report']),",
    },
    named: /one-pager|one-page summary/i,
  },
  client_reports: {
    status: 'built',
    risk: 'agency_white_label',
    what: 'Client reports sent on a schedule to a contact who confirmed, naming the agency (CC-31’s hourly run).',
    proof: { kind: 'exists', path: 'apps/web/lib/v2/agency/schedules-run.ts' },
    named: /client reports?|sent for you/i,
  },
  client_matrix: {
    status: 'built',
    risk: 'agency_white_label',
    what: 'The client matrix, every client site on one screen (/agency, CC-31).',
    proof: { kind: 'exists', path: 'apps/web/app/agency/(list)/page.tsx' },
    named: /client matrix/i,
  },
  fix_packets: {
    status: 'built',
    what: 'Each fix with its copy-paste packet (GET /api/fixes/[id]/packet).',
    proof: { kind: 'exists', path: 'apps/web/app/api/fixes/[id]/packet/route.ts' },
  },
  ai_letter: {
    status: 'built',
    risk: 'ai_letter',
    what: 'The AI readability letter of an audit.',
    proof: { kind: 'exists', path: 'apps/web/lib/v2/letters.ts' },
    named: /AI readability (?:letter|grade)|both grades/i,
  },
  slack_alerts: {
    status: 'built',
    risk: 'slack',
    what: 'Alerts posted to the account’s Slack webhook: CC-28’s alert, through `slackPoster`.',
    proof: { kind: 'exists', path: 'apps/web/lib/v2/monitor/slack.ts' },
    named: /\bSlack\b/i,
  },
  exports: {
    status: 'built',
    what: 'Exporting an audit as a PDF, and its pages as CSV, JSON or an edge list (POST /api/reports, CC-31).',
    proof: { kind: 'exists', path: 'apps/web/app/api/reports/route.ts' },
  },
  staging: {
    status: 'built',
    // The deploy hook is built (row 20, F-097; its migration is applied in production). Whether it
    // reads "coming" is the Goal 1 switch's (`staging_deploys:coming`), as for Slack, so taking the
    // entry out of the variable makes it live on every page at once (note 033).
    risk: 'staging_deploys',
    what: 'Auditing a staging URL on each deploy: a deploy calls the staging site’s signed hook, and a check of it is queued.',
    proof: { kind: 'exists', path: 'apps/web/app/api/hooks/deploy/[hook]/route.ts' },
    named: /\bstaging\b/i,
  },
  renders: {
    status: 'built',
    risk: 'rendering',
    what: 'Full renders of every graded page, up to 500 pages a run, counted against the plan’s monthly allowance (Pro 10, Agency 30) and refunded when a run fails: the request on the site and Without-JS pages, and its own function (row 17).',
    proof: { kind: 'exists', path: 'inngest/full-render.ts' },
    named: /\brenders?\b/i,
  },
  trial_reminder: {
    status: 'built',
    what: 'The email three days before a trial ends: CC-28’s trial reminder.',
    proof: { kind: 'exists', path: `${MAIL_TEMPLATES}/trial-reminder.ts` },
  },
  renewal_reminders: {
    status: 'coming',
    what: `The one reminder email ${RENEWAL_REMINDER_DAYS} days before an annual renewal: no step builds its template yet.`,
    proof: { kind: 'absent', path: `${MAIL_TEMPLATES}/renewal-reminder.ts` },
    named: /renewal reminders?|before an annual renewal/i,
  },
  agency_plus_reply: {
    status: 'built',
    what: 'An Agency Plus request mailed to the inbox the reply comes from: the `agency_plus_contact` template.',
    proof: { kind: 'exists', path: `${MAIL_TEMPLATES}/agency-plus-contact.ts` },
  },
  observed_crawlers: {
    status: 'coming',
    what: 'The crawlers seen visiting your own site (observed activity): nothing reads a site’s visits yet.',
    proof: { kind: 'nowhere', dirs: SOURCE_DIRS, text: 'observed_activity' },
    named: /observed activity|crawlers it has seen|seen on your site/i,
  },
  evidence_condensed: {
    status: 'coming',
    what: 'Condensing old evidence to headers and the parts of pages that changed: no job does it; evidence is kept whole.',
    proof: {
      kind: 'nowhere',
      dirs: [
        'inngest',
        'packages/worker/src',
        'packages/engine/src',
        'apps/web/app/api',
        'apps/web/lib/v2/pipeline',
        'apps/web/lib/v2/monitor',
      ],
      text: /condens/i,
    },
    named: /condensed|older than \d+ days/i,
  },
  agency_workspace: {
    status: 'built',
    what: 'The agency workspace, where an agency account’s sites are added and audited (/agency, CC-31).',
    proof: { kind: 'exists', path: 'apps/web/app/agency/(list)/page.tsx' },
  },
  // The sprint's features are built, and named only while on for everyone (`sprintPublic`).
  daily_watch: {
    status: 'built',
    what: 'The daily look at every paid site, and its robots.txt read every hour.',
    proof: { kind: 'exists', path: 'apps/web/lib/v2/monitor/daily-look.ts' },
  },
  watched_pages: {
    status: 'built',
    what: 'The pages of a site picked to be read at each look.',
    proof: { kind: 'exists', path: 'apps/web/app/api/sites/[id]/watched-pages/route.ts' },
  },
  timeline: {
    status: 'built',
    what: 'Every change to a site in one list, as far back as the plan reads.',
    proof: { kind: 'exists', path: 'apps/web/app/timeline/page.tsx' },
  },
  incidents: {
    status: 'built',
    what: 'One message per problem and one when it ends, by email and Slack, and by webhook where that is on.',
    proof: { kind: 'exists', path: 'apps/web/lib/v2/monitor/incident-delivery.ts' },
  },
  webhooks: {
    status: 'built',
    what: 'Alerts posted to an address of the account’s own, signed.',
    proof: { kind: 'exists', path: 'apps/web/app/api/integrations/webhook/route.ts' },
  },
  proof_reports: {
    status: 'built',
    what: 'The monthly proof report of a site (/reports).',
    proof: {
      kind: 'exists',
      path: 'apps/web/components/v2/screens/reports-proof/ProofReportScreen.tsx',
    },
  },
  today_board: {
    status: 'built',
    what: 'The Today board, every client site with what changed on it (/agency).',
    proof: { kind: 'exists', path: 'apps/web/components/v2/screens/agency/TodayBoard.tsx' },
  },
  client_routing: {
    status: 'built',
    what: 'Each client’s alerts sent to that client’s own Slack channel, webhook or contact.',
    proof: { kind: 'exists', path: 'apps/web/app/api/sites/[id]/alert-route/route.ts' },
  },
};
