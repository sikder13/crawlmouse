/**
 * The day-2 follow-up (issue #529), `crawlmouse.mail.follow-up`: one email, two days after a visitor
 * left an address on an audit no account kept and was told of the follow-up (the notify route,
 * apps/web/app/api/checks/[id]/notify/notify.ts). Event-driven: the run sleeps two days, so there is no
 * cron. Registered with the mail functions, with V2_CHECKS_PUBLIC=1.
 *
 * The event names the check only. The audited host is read before the sleep and carried in the run,
 * because an audit nobody keeps is deleted before day 2 (check-expiry.ts). The address is read when
 * the run wakes and is in no event or step output; an address removed meanwhile is not mailed.
 */
import { inngest } from './client';
import { guarded, MAIL_CONCURRENCY, MAIL_RETRIES } from './mail';

export const FOLLOW_UP_FN_ID = 'crawlmouse.mail.follow-up';

/** How long after the address was left the follow-up is sent. */
export const FOLLOW_UP_DELAY = '2d';

export interface FollowUpHandlers {
  /** The audited host; null when there is no such check any more. */
  host(checkId: string): Promise<string | null>;
  /** Decides whether to send, and sends; a short outcome word for the run's output. */
  send(checkId: string, host: string): Promise<string>;
}

export function createFollowUpFn(handlers: () => FollowUpHandlers) {
  return inngest.createFunction(
    {
      id: FOLLOW_UP_FN_ID,
      retries: MAIL_RETRIES,
      // One run per check for 24 hours; the send ledger's key holds an address to one mail after that.
      idempotency: 'event.data.checkId',
      concurrency: { limit: MAIL_CONCURRENCY },
    },
    { event: 'follow_up.requested' },
    async ({ event, step }) => {
      const { checkId } = event.data;
      const host = await step.run('host', () => handlers().host(checkId));
      if (host === null) return 'not_found';
      await step.sleep('day-2', FOLLOW_UP_DELAY);
      return step.run('send', () => guarded(FOLLOW_UP_FN_ID, () => handlers().send(checkId, host)));
    },
  );
}
