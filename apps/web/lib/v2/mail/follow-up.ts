/**
 * The day-2 follow-up's handlers (issue #529), which inngest/follow-up.ts runs. `send` decides on the
 * state as it stands on day 2:
 *
 *   sent      an address is waiting, and its audit was kept with a result (the mail links to it), or
 *             nobody kept it (the mail says it was deleted and offers a new one);
 *   not sent  no address is waiting (`stopped`); or an account kept the audit and then removed the
 *             site (`removed`), is being deleted (`marked`), or the audit has no result (`no_result`);
 *             or the address is suppressed (the ledger's answer).
 *
 * Once per address: the ledger key is `day2:<address hash>`, so a retried step, a replayed event and
 * the same address left on another audit claim one row, and the second send is answered `done`.
 *
 * The ledger's kind is `check_notify`. `email_sends.kind` is a CHECK in SQL, so a kind of its own would
 * need a migration; this is the kind of mail to an address left on an audit, and a suppression stops it.
 */
import type { FollowUpHandlers } from '../../../../../inngest/follow-up';
import { hashMailAddress } from './address-hash';
import type { FollowUpStore } from './follow-up-store';
import { unsubscribeHeaders } from './headers';
import { addressStopLinks } from './links';
import { MailRetry, send, type MailDeps } from './send';
import { followUp } from './templates/follow-up';

export interface FollowUpDeps {
  mail: MailDeps;
  store: FollowUpStore;
  /** `EMAIL_LINK_SECRET`: with none the stop link cannot be made, and nothing is sent. */
  linkSecret: string | null;
}

const RESULT = new Set(['finished', 'partial']);

/** A store call that failed is retried: nothing was sent by it, and the ledger holds what was. */
async function retried<T>(what: Promise<T>, code: string): Promise<T> {
  try {
    return await what;
  } catch {
    throw new MailRetry(code);
  }
}

export function followUpHandlers({ mail, store, linkSecret }: FollowUpDeps): FollowUpHandlers {
  async function decide(checkId: string, host: string, to: string): Promise<string> {
    if (linkSecret === null || mail.pepper === null) {
      mail.log('mail.unconfigured', {
        kind: 'check_notify',
        link_secret: linkSecret === null ? 0 : 1,
        pepper: mail.pepper === null ? 0 : 1,
      });
      return 'unconfigured';
    }
    const check = await retried(store.check(checkId), 'read_failed');
    const accountId = check?.accountId ?? null;
    if (check !== null && accountId !== null) {
      if (check.removed) return 'removed';
      if (check.marked) return 'marked';
      if (!RESULT.has(check.status)) return 'no_result';
    }
    const hash = hashMailAddress(mail.pepper, to);
    const stop = addressStopLinks(linkSecret, hash, mail.now());
    return send(mail, {
      kind: 'check_notify',
      to,
      idempotencyKey: `day2:${hash}`,
      accountId,
      render: async () =>
        followUp({ host, checkId, kept: accountId !== null, unsubscribeUrl: stop.page }),
      headers: () => unsubscribeHeaders({ url: stop.oneClick }),
    });
  }

  return {
    host: async (checkId) => (await store.check(checkId))?.host ?? null,

    async send(checkId, host) {
      const to = await retried(store.address(checkId), 'read_failed');
      if (to === null) return 'stopped';
      const outcome = await decide(checkId, host, to);
      // Handled, whichever way: the address is not kept past it. A retry of this finds the send `done`.
      await retried(store.remove(checkId), 'remove_failed');
      return outcome;
    },
  };
}
