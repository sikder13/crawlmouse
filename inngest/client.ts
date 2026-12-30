import { Inngest, EventSchemas } from 'inngest';
import type { AccountState, Fix } from '@crawlmouse/types/v2';
import type {
  CheckBatchEnded,
  CheckCancelRequested,
  CheckNotifyRequested,
  CheckReplayRequested,
  CheckFailed,
  CheckFinished,
  CheckRequested,
} from './check-events';
import type { BillingJobSummary } from './billing-job-report';
import { failureReportingMiddleware } from './failure-reporting';

export {
  setInngestFailureReporter,
  type InngestFailureReport,
  type InngestFailureReporter,
} from './failure-reporting';

type Events = {
  'audit.requested': {
    data: {
      auditId: string;
      url: string;
      pageCap?: number;
      perHostConcurrency?: number;
      basicAuth?: { username: string; password: string };
      extraHeaders?: Record<string, string>;
      commitSha?: string;
      environment?: string;
      branch?: string;
      deploymentId?: string;
    };
  };
  // grade/score are NULL when the SPEC 5.1a refusal gate withheld a verdict. This event feeds the
  // completed EMAIL, which leaves our control entirely — it must never render a letter we refused.
  'audit.completed': { data: { auditId: string; grade: string | null; score: number | null } };
  'audit.failed': { data: { auditId: string; reason: string } };
  // User pressed "Cancel" on a running audit → the worker stops via auditFn.cancelOn and the cancel
  // route marks the row 'canceled'. `match: 'data.auditId'` scopes the cancellation to that one run.
  'audit.cancel.requested': { data: { auditId: string } };
  // Triggers an explicit, real reconcile (the scheduled cron is dry-run only). `mode` defaults
  // to 'full'; 'single-customer' additionally requires `customerId`.
  'billing.reconcile.requested': {
    data: { mode?: 'dry-run' | 'single-customer' | 'full'; customerId?: string };
  };
  // v2 billing (CC-03): the entitlement machine's `event` and `email` effects, sent by
  // apps/web/lib/billing/effects.ts. Data shapes as ARCH-2 §4.1 lists them.
  'trial.started': {
    data: { accountId: string; trialEndsAt: string; variant: 'no_card' | 'card_required' };
  };
  'trial.converted': { data: { accountId: string } };
  // S-04: one billing job run's summary (billing-job-report.ts): counts, reasons and account ids,
  // never an address. Nothing is triggered by it; the heartbeat and the status script read it back.
  'billing.job.summary': { data: BillingJobSummary };
  'entitlement.changed': { data: { accountId: string; from: AccountState; to: AccountState } };
  // CC-28's mailer handles it; nothing in CC-03 does.
  // CC-27b's three account emails name one link row (account_tokens), never an address or a token;
  // the mailer mints the link through issue_account_link (apps/web/lib/v2/account/emails.ts).
  'email.requested': {
    data:
      | { accountId: string; template: 'trial_reminder' }
      | {
          accountId: string;
          template: 'email_change_confirm' | 'email_change_notice' | 'account_delete';
          tokenId: string;
        }
      // CC-29: the Agency Plus contact form names its contact_requests row, never the address.
      | { template: 'agency_plus_contact'; contactId: string }
      // Issue #499: the Feedback form names its contact_requests row the same way.
      | { template: 'feedback'; contactId: string };
  };
  // CC-27b: a deletion was confirmed, one event per account it marked. deletionCancelFn ends the
  // account's subscription through CC-03's cancel, and the account's trialLifecycleFn stops (cancelOn,
  // matched on the account). Names the person and the account only.
  'account.deletion_confirmed': { data: { userId: string; accountId: string } };
  // CC-27b: a deletion was undone in its window. deletionResumeFn continues the subscriptions the
  // deletion set to end (restore_account names them), and a deletionCancelFn still waiting stops.
  'account.restored': { data: { userId: string; subscriptionIds: string[] } };
  // The v2 check pipeline (CC-20b, check.ts). Registered only when V2_PIPELINE=1.
  'check.requested': { data: CheckRequested };
  'check.batch.ended': { data: CheckBatchEnded };
  'check.finished': { data: CheckFinished };
  'check.failed': { data: CheckFailed };
  'check.cancel.requested': { data: CheckCancelRequested };
  // Row 17: a check that took one of its account's full renders asks for it (full-render.ts), and
  // the full render says when it has merged, or rendered nothing. Names the check only.
  'check.render-full.requested': { data: CheckRequested };
  'check.render-full.done': { data: { checkId: string; merged: boolean } };
  // An operator asked for a check that failed persist_failed to be saved from its stored built file
  // (check-replay.ts). Names the check only.
  'check.replay.requested': { data: CheckReplayRequested };
  // A visitor asked to be told when a check ends (CC-22b). CC-28's mailer handles it; the address
  // stays in checks.notify_email and is not in the event.
  'check.notify_requested': { data: CheckNotifyRequested };
  // Issue #529: a visitor who was told of the day-2 follow-up left an address on an audit nobody
  // keeps (follow-up.ts). Names the check only; the address is in no event.
  'follow_up.requested': { data: { checkId: string } };
  // Row 18: for a member's change of a site's competitor list (the site edit route is to send it);
  // competitors.ts audits the list against the site's latest ended check. Names the site only.
  'competitors.requested': { data: { siteId: string } };
  // Row 23: the sentinel's hourly tick asks for one watch of a paid site on a UTC day. Names the
  // site and the day only.
  'sentinel.watch': { data: { siteId: string; day: string } };
  // Issue #641: the hourly tick asks for one robots.txt read of a site, naming the UTC hour's start;
  // and a daily or manual look asks for the site's watched pages, naming its looks row (looks.ts).
  'look.robots.requested': { data: { siteId: string; hour: string } };
  'look.pages.requested': { data: { siteId: string; lookId: string } };
  // Issue #763: a kept site's deploy hook was called, and the site is looked at once, at `at`
  // (looks.ts). `deployRef` is what the call named the deploy by, null for none. No token, no address.
  'look.deploy.requested': { data: { siteId: string; deployRef: string | null; at: string } };
  // Issue #659: an outgoing webhook's next attempt is due at `at` (webhook.ts). Names the account and
  // the delivery row; no URL, message or secret.
  'webhook.retry.requested': { data: { accountId: string; deliveryId: string; at: string } };
  // Issue #678: an urgent condition was seen once, and is read again when the event is due (`ts`, two
  // minutes on). The sighting is kept here and nowhere else until that read agrees.
  // apps/web/lib/v2/monitor/incident-functions.ts sends it, and incidents.ts handles it.
  'incident.confirm.requested': {
    data: {
      accountId: string;
      siteId: string;
      lookId: string | null;
      sighting: {
        cause: { site_id: string; cause_key: string; level: 'urgent' };
        target: string;
        seen_at: string;
        confirm_at: string;
      };
      condition:
        | { kind: 'blocked'; via: 'robots' | 'page'; uas: string[]; paths: string[] }
        | { kind: 'text'; ua: string | null; path: string; words: number };
      parts: {
        what_changed: string;
        where: string;
        likely_cause: string;
        next_step: string;
        what_tested: string;
      };
      source: string | null;
    };
  };
  // Issue #703: an incident opened or recovered, so its message is due (incidents.ts sends and handles
  // it). `source` is how it was seen. Names no address: who is told is read when it is sent.
  'incident.delivery.requested': {
    data: { accountId: string; incidentId: string; source: string | null };
  };
  // CC-26b: a member asked for a fix's packet to be emailed to a developer
  // (POST /api/fixes/[id]/email-developer). The request, address included, is a
  // fix_email_requests row; the event names that row and no address, so none sits in Inngest's
  // event history. CC-28's mailer reads the row and sends; nothing in CC-26b does. `framework`: the
  // body of the packet the reader had on screen, as the packet records it; none means its own.
  'fix.email_developer_requested': {
    data: { requestId: string; framework?: NonNullable<Fix['packet']>['framework'] };
  };
  // CC-31: an invitation to a seat was written or re-sent (apps/web/lib/v2/agency/seats.ts). The
  // event names the seat and the invitation's number, never an address or a token: the handler
  // reads the address from the seat and mints the token through issue_seat_invite.
  'seat.invite.requested': { data: { seat_id: string; seq: number } };
  // CC-31: the two mails of a client report schedule (inngest/mail.ts). Each names a row and holds
  // no address and no token: the confirmation asked of a site's client contact, and a report to send.
  // request_id names one request for a confirmation. The mail's ledger key holds it, so an event
  // that repeats a value asks for no second mail; the handler refuses an empty one and one longer
  // than 100 characters.
  'report.confirmation.requested': { data: { site_id: string; request_id: string } };
  'report.send.requested': { data: { report_id: string } };
  // CC-28 D6: one account's weekly summary is due (inngest/summary.ts). Names the account and the
  // week only; the recipients are read when it is sent.
  'summary.requested': { data: { accountId: string; weekKey: string; weekStart: string } };
  // Issue #698: one account's weekly incident digest is due. Names the account, that Friday 09:00 and
  // its date. apps/web/lib/v2/monitor/digest-functions.ts sends it, and incidents.ts handles it.
  'incident.digest.requested': { data: { accountId: string; dueAt: string; week: string } };
};

export const inngest = new Inngest({
  id: 'crawlmouse',
  schemas: new EventSchemas().fromRecord<Events>(),
  // A step or run that fails its final attempt is reported, with its function and run ids, to the
  // reporter the web app registers (failure-reporting.ts, S-02).
  middleware: [failureReportingMiddleware],
});
