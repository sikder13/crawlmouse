/**
 * The mail handlers inngest/mail.ts runs (D2, D11), over injected ports. Each reads what it needs,
 * decides whether there is anything to send, and sends through `send()` with an idempotency key built
 * from the event's ids, so a replayed event, a retried step or the second of two triggers claims the
 * same ledger row and sends nothing more:
 *
 *   account links   account_link:<tokenId>                    (recipient: account_link_recipient)
 *   trial reminder  trial_reminder:<accountId>:<trialEndsAt>  (one per trial end)
 *   check notify    check_notify:<checkId>
 *   fix to a dev    fix_to_developer:<requestId>
 *   seat invite     seat_invite:<seatId>:<seq>                (recipient: the seat's invited address)
 *   Agency Plus     agency_plus_contact:<contactId>           (recipient: the sales inbox, always)
 *   Feedback        feedback:<contactId>                      (recipient: the same inbox, always)
 *
 * `reportMailHandlers` holds the two mails of a client report schedule, over their own port:
 *
 *   confirmation    report_confirm:<siteId>:<requestId>       (recipient: the site's client contact)
 *   client report   client_report:<reportId>
 *
 * The invitation's link, the confirmation's and a report's two are minted inside `render`, after the
 * claim, as an account link is (Q10).
 *
 * A database read that fails before anything is claimed throws `MailRetry`: nothing was sent and
 * nothing claimed, so the step can safely try again. What happens from the claim to the ledger's
 * record is `send()`'s, which answers a failure there with `MailRetry` too; a fix email's `sent_at`
 * write that fails after the send is retried the same way.
 */
import { CONFIRM_MAILS_PER_DAY } from '../agency/confirm-bounds';
import type {
  EmailRequestedData,
  MailHandlers,
  ReportMailHandlers,
} from '../../../../../inngest/mail';
import { packetBodies, packetPrompt } from '../view/segment/fixes';
import type { AgencyCapture } from '../agency/events';
import { checkRef } from '../pipeline/public';
import { afterTrial } from './after-trial';
import { hashMailAddress } from './address-hash';
import { unsubscribeHeaders } from './headers';
import { reportDeclineUrl, reportPauseUrl } from './links';
import { MailRetry, send, type MailDeps } from './send';
import type { MailStore, ReportMailStore } from './store';
import { accountDelete, emailChangeConfirm, emailChangeNotice } from './templates/account-links';
import { AGENCY_PLUS_INBOX, agencyPlusContact } from './templates/agency-plus-contact';
import { checkNotify } from './templates/check-notify';
import { clientReport } from './templates/client-report';
import { feedback } from './templates/feedback';
import { fixToDeveloper } from './templates/fix-to-developer';
import { reportConfirm } from './templates/report-confirm';
import { seatInvite } from './templates/seat-invite';
import { trialReminder } from './templates/trial-reminder';
import { trialReminderKey } from './trial-key';
import type { MailAttachment, RenderedMail } from './types';
import { clientSectionsOf } from '../reports/client-report-doc';
import { reportFileName } from '../reports/file-name';
import type { ReportDoc } from '../reports/generate';

/**
 * Sends a product event with no request (no cookie header): `captureServerEvent(null, …)`, with the
 * account the event is about, or null for a check no account keeps.
 */
export type CaptureEvent = (
  event: 'check_finished',
  distinctId: string,
  properties: Readonly<Record<string, unknown>>,
  accountId: string | null,
) => Promise<void>;

export interface MailHandlerDeps {
  mail: MailDeps;
  store: MailStore;
  capture: CaptureEvent;
  /** Whether paid plans are open; with them closed the trial reminder offers none. Open by default. */
  plansOpen?: () => boolean;
  /** Whether the check-notify email says a score was withheld (`withheldEmailOn`). Off by default. */
  saysWithheld?: () => boolean;
}

/** The link row each account template's `tokenId` names (CC-27b's emits). */
const LINK_KIND = {
  email_change_confirm: 'email_change',
  email_change_notice: 'email_change_undo',
  account_delete: 'delete_confirm',
} as const;

const ENDED = new Set(['finished', 'partial', 'failed']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const TRIAL_STATES = { pro_trial: 'pro', agency_trial: 'agency' } as const;

/** A read before any claim: a failure is retried, since nothing has been sent or claimed. */
async function read<T>(what: Promise<T>): Promise<T> {
  try {
    return await what;
  } catch {
    throw new MailRetry('read_failed');
  }
}

export function mailHandlers(d: MailHandlerDeps): MailHandlers {
  const { mail, store } = d;

  async function accountLink(
    data: Extract<EmailRequestedData, { tokenId: string }>,
  ): Promise<string> {
    const row = await read(store.accountLinkRecipient(data.tokenId));
    if (row === null) return 'link_unusable';
    if (row.kind !== LINK_KIND[data.template]) return 'kind_mismatch';
    return send(mail, {
      kind: data.template,
      to: row.recipient,
      idempotencyKey: `account_link:${data.tokenId}`,
      accountId: data.accountId,
      // Minted only now, after the claim answered go (Q10); the token goes into the link and nowhere else.
      render: async (): Promise<RenderedMail | null> => {
        const issued = await store.issueAccountLink(data.tokenId);
        const token = (kind: string) => issued.find((l) => l.kind === kind)?.token;
        const main = token(row.kind);
        if (main === undefined) return null;
        if (data.template === 'email_change_confirm') return emailChangeConfirm({ token: main });
        if (data.template === 'email_change_notice') return emailChangeNotice({ token: main });
        const restore = token('delete_restore');
        return restore === undefined
          ? null
          : accountDelete({ confirmToken: main, restoreToken: restore });
      },
    });
  }

  async function trial(accountId: string): Promise<string> {
    const a = await read(store.trialAccount(accountId));
    if (a === null) return 'not_found';
    if (a.marked) return 'marked';
    if (!a.remind) return 'opted_out';
    const plan = TRIAL_STATES[a.state as keyof typeof TRIAL_STATES];
    if (plan === undefined || a.trialEndsAt === null || a.trialVariant === null) {
      return 'not_in_trial';
    }
    const endsAt = new Date(a.trialEndsAt);
    if (endsAt.getTime() <= mail.now().getTime()) return 'trial_over';
    if (a.ownerEmail === null) return 'no_owner';
    // Read before the claim, so a failed read is retried with nothing claimed.
    const closed = a.trialVariant === 'no_card' && d.plansOpen?.() === false;
    const after = closed
      ? afterTrial(
          await read(store.trialSites(accountId)),
          await read(store.trialOtherSeats(accountId)),
        )
      : undefined;
    return send(mail, {
      kind: 'trial_reminder',
      to: a.ownerEmail,
      idempotencyKey: trialReminderKey(accountId, endsAt),
      accountId,
      render: async () =>
        trialReminder({
          plan,
          variant: a.trialVariant!,
          endsAt: endsAt.toISOString(),
          timezone: a.timezone,
          ...(after ? { after } : {}),
        }),
    });
  }

  /**
   * An Agency Plus request: to the sales inbox, never to the address the form was given, which is
   * data in the body. A row already marked sent, or none, sends nothing; `sent_at` is set after the
   * send as the fix email's is. A Feedback message (issue #499) is a row of the same table and goes
   * the same way with its own words; its ledger kind is this one, the ledger's kind for our inbox.
   */
  async function ownInbox(
    contactId: string,
    template: 'agency_plus_contact' | 'feedback',
  ): Promise<string> {
    if (!UUID.test(contactId)) return 'not_found';
    const r = await read(store.contactRequest(contactId));
    if (r === null) return 'not_found';
    if (r.sentAt !== null) return 'already_sent';
    const outcome = await send(mail, {
      kind: 'agency_plus_contact',
      to: AGENCY_PLUS_INBOX,
      idempotencyKey: `${template}:${contactId}`,
      accountId: null,
      render: async () =>
        template === 'feedback'
          ? feedback({ email: r.email, note: r.note })
          : agencyPlusContact({ email: r.email, sites: r.sites, note: r.note }),
    });
    if (outcome === 'sent' || outcome === 'done') {
      try {
        await store.markContactSent(contactId, mail.now());
      } catch {
        throw new MailRetry('mark_sent_failed');
      }
    }
    return outcome;
  }

  return {
    async accountEmail(data) {
      if (data.template === 'agency_plus_contact' || data.template === 'feedback') {
        return ownInbox(data.contactId, data.template);
      }
      return data.template === 'trial_reminder' ? trial(data.accountId) : accountLink(data);
    },

    async checkNotify(checkId) {
      const c = await read(store.notifyCheck(checkId));
      if (c === null) return 'not_found';
      if (c.notifyEmail === null) return 'no_address';
      if (!ENDED.has(c.status)) return 'waiting';
      const withheld = c.scoreWithheld === true && d.saysWithheld?.() === true;
      return send(mail, {
        kind: 'check_notify',
        to: c.notifyEmail,
        idempotencyKey: `check_notify:${checkId}`,
        accountId: c.accountId,
        render: async () =>
          checkNotify({
            host: c.host,
            checkId,
            outcome: c.status === 'failed' ? 'failed' : withheld ? 'withheld' : 'finished',
          }),
      });
    },

    async fixToDeveloper(requestId, framework) {
      const r = await read(store.fixEmailRequest(requestId));
      if (r === null) return 'not_found';
      if (r.fix.packet === null) return 'no_packet';
      // The steps the reader had on screen; an event naming none (one from before the field, or
      // the dashboard's form) sends the packet's own. A named body a later check removed is not
      // swapped for another framework's: nothing is sent.
      const packet =
        framework === undefined
          ? r.fix.packet
          : packetBodies(r.fix.packet).find((b) => b.framework === framework);
      if (packet === undefined) return 'no_body';
      const outcome = await send(mail, {
        kind: 'fix_to_developer',
        to: r.toEmail,
        idempotencyKey: `fix_to_developer:${requestId}`,
        accountId: r.accountId,
        render: async () =>
          fixToDeveloper({
            host: r.host,
            fixTitle: r.fix.title,
            packet: packetPrompt(r.fix, packet),
          }),
      });
      // `done`: sent by an earlier run that stopped before recording it. A failed write is retried:
      // the ledger already answers `done`, so the retry records the time and sends nothing.
      if (outcome === 'sent' || outcome === 'done') {
        try {
          await store.markFixEmailSent(requestId, mail.now());
        } catch {
          throw new MailRetry('mark_sent_failed');
        }
      }
      return outcome;
    },

    async checkFinished(checkId) {
      const c = await read(store.finishedCheck(checkId));
      if (c === null) return 'not_found';
      // A competitor's check is audited for a customer's comparison, not by anyone: not an audit.
      if (c.competitor) return 'competitor';
      const ref = checkRef(checkId);
      await d.capture(
        'check_finished',
        c.accountId === null ? `check:${ref}` : `account:${c.accountId}`,
        { trigger: c.trigger, status: c.status, check_ref: ref, source: 'pipeline' },
        c.accountId,
      );
      return 'captured';
    },

    async seatInvite(seatId, seq) {
      const invitation = await read(store.seatInvitation(seatId, seq));
      if (invitation === null) return 'not_invited';
      if (invitation.marked) return 'marked';
      return send(mail, {
        kind: 'seat_invite',
        to: invitation.recipient,
        idempotencyKey: `seat_invite:${seatId}:${seq}`,
        accountId: invitation.accountId,
        // Minted only now, after the claim answered go: an event replayed once its mail is
        // recorded as sent claims nothing and mints nothing, and a resend is another key. An attempt
        // retried after its claim mints again (spec 31 §6). The token goes into the link and
        // nowhere else.
        render: async () => {
          const issued = await store.issueSeatInvite(seatId, seq, mail.now());
          // No row: accepted, removed, re-sent or its account marked since the read above. The
          // link is mailed only to the address it was issued for.
          if (issued === null || issued.recipient !== invitation.recipient) return null;
          return seatInvite({
            token: issued.token,
            accountName: issued.accountName,
            role: issued.role,
          });
        },
      });
    },
  };
}

/** The day's bounds on confirmation mail, kept here from the ledger (`../agency/confirm-bounds`). */
export { CONFIRM_MAILS_PER_DAY };

/** The longest `request_id` a confirmation's ledger key takes; the key itself holds 200 characters. */
export const REQUEST_ID_MAX = 100;

export interface ReportMailHandlerDeps {
  mail: MailDeps;
  store: ReportMailStore;
  /** `first_client_report_sent`, when the report mailed is the account's first (CC-31 D10). */
  capture: AgencyCapture;
  /**
   * Whether the pause link can be made (`EMAIL_LINK_SECRET` is set). A report is not mailed
   * without its pause link: with this false, nothing is read, claimed or sent.
   */
  pauseLinks: boolean;
  /**
   * R-1: draws a report document as a PDF (`renderPdf`), for the client report's attachment. With
   * none, the report is mailed with its link only, as before.
   */
  pdf?: (doc: ReportDoc) => Promise<Uint8Array>;
}

/** The largest PDF a client report attaches: 5 MB. A larger one is left out and the link stays. */
export const ATTACHMENT_MAX_BYTES = 5 * 1024 * 1024;

/**
 * The report's PDF as an attachment, or null. A PDF that cannot be made or is over the cap is left
 * out and the reason logged with the kind alone: the mail is sent with its link, never failed for it.
 */
async function reportAttachment(
  d: ReportMailHandlerDeps,
  doc: ReportDoc,
  host: string,
): Promise<MailAttachment | null> {
  if (d.pdf === undefined) return null;
  let bytes: Uint8Array;
  try {
    bytes = await d.pdf(doc);
  } catch {
    d.mail.log('mail.attachment_skipped', { kind: 'client_report', reason: 'pdf_failed' });
    return null;
  }
  if (bytes.length > ATTACHMENT_MAX_BYTES) {
    d.mail.log('mail.attachment_skipped', {
      kind: 'client_report',
      reason: 'over_cap',
      bytes: bytes.length,
    });
    return null;
  }
  return {
    filename: reportFileName({
      host,
      createdAt: d.mail.now().toISOString(),
      kind: 'client_report',
      format: 'pdf',
    }),
    content: bytes,
  };
}

export function reportMailHandlers(d: ReportMailHandlerDeps): ReportMailHandlers {
  const { mail, store, capture } = d;
  return {
    async reportConfirm(siteId, requestId) {
      if (requestId.length === 0 || requestId.length > REQUEST_ID_MAX) return 'invalid_request';
      // A request to confirm is not mailed without its "Don't ask me again" link, which is made
      // with the link secret, as a report is not mailed without its pause link.
      if (!d.pauseLinks) {
        mail.log('mail.unconfigured', { kind: 'report_confirm', link_secret: 0 });
        return 'unconfigured';
      }
      const contact = await read(store.confirmationRecipient(siteId));
      if (contact === null) return 'not_found';
      const key = `report_confirm:${siteId}:${requestId}`;
      // The day's bound, on the mail itself: the hourly run asks with no bound of its own, and a
      // confirmation is account mail, which a complaint does not stop. With no pepper there is no
      // hash to count by, and `send` below answers `unconfigured`.
      if (mail.pepper !== null) {
        const since = new Date(mail.now().getTime() - 24 * 60 * 60 * 1000);
        const held = await read(
          store.confirmationsSince(
            contact.accountId,
            hashMailAddress(mail.pepper, contact.recipient),
            since,
            key,
          ),
        );
        if (
          held.account >= CONFIRM_MAILS_PER_DAY.account ||
          held.address >= CONFIRM_MAILS_PER_DAY.address
        ) {
          mail.log('mail.bounded', { kind: 'report_confirm' });
          return 'bounded';
        }
      }
      // Set by `render`, which `send` calls before it asks for the headers.
      let unsubscribe: Readonly<Record<string, string>> = {};
      return send(mail, {
        kind: 'report_confirm',
        to: contact.recipient,
        idempotencyKey: key,
        accountId: contact.accountId,
        headers: () => unsubscribe,
        render: async () => {
          const issued = await store.issueConfirmation(
            siteId,
            mail.now(),
            requestId,
            contact.recipient,
          );
          if (issued === null || issued.recipient !== contact.recipient) return null;
          // "Don't ask me again" is the message's one-click List-Unsubscribe target: a mail
          // client's unsubscribe stops these requests for good. Its token is the address's own,
          // the same in each request, so the link of an earlier mail answers as this one does.
          unsubscribe = unsubscribeHeaders({ url: reportDeclineUrl(issued.declineToken) });
          return reportConfirm({
            token: issued.token,
            declineToken: issued.declineToken,
            agencyName: issued.agencyName,
            host: issued.host,
          });
        },
      });
    },

    async clientReport(reportId) {
      if (!d.pauseLinks) {
        mail.log('mail.unconfigured', { kind: 'client_report', link_secret: 0 });
        return 'unconfigured';
      }
      const contact = await read(store.clientReportRecipient(reportId));
      if (contact === null) return 'not_found';
      // Set by `render`, which `send` calls before it asks for the headers.
      let unsubscribe: Readonly<Record<string, string>> = {};
      const outcome = await send(mail, {
        kind: 'client_report',
        to: contact.recipient,
        idempotencyKey: `client_report:${reportId}`,
        accountId: contact.accountId,
        render: async () => {
          const issued = await store.issueClientReport(reportId, mail.now());
          if (issued === null || issued.recipient !== contact.recipient) return null;
          // The pause link is the message's footer link and its one-click List-Unsubscribe target.
          unsubscribe = unsubscribeHeaders({ url: reportPauseUrl(issued.pauseToken) });
          return clientReport({
            agencyName: issued.agencyName,
            host: issued.host,
            headline: issued.headline,
            lines: issued.lines,
            footer: issued.footer,
            shareToken: issued.shareToken,
            pauseToken: issued.pauseToken,
            sections: clientSectionsOf(issued.doc),
            // Drawn from the document the share link serves: one snapshot.
            attachment: await reportAttachment(d, issued.doc, issued.host),
          });
        },
        headers: () => unsubscribe,
      });
      // The row becomes `sent` once its mail has gone. `done` is a mail an earlier run sent and
      // stopped before it marked: the mark is made now, and a report already marked answers null.
      if (outcome === 'sent' || outcome === 'done') {
        // A mark that fails is retried with the step: the retry claims `done`, sends nothing, and
        // marks. Thrown plainly it would end the step, and the mailed report would stay `scheduled`.
        const marked = await store.markClientReportSent(reportId, mail.now()).catch(() => {
          throw new MailRetry('mark_sent_failed');
        });
        if (marked?.first) {
          await capture('first_client_report_sent', { accountId: marked.accountId }, {});
        }
      }
      return outcome;
    },
  };
}
