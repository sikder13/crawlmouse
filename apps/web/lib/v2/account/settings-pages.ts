/**
 * What the live Settings, Settings › Plan, Settings › Delete and Trial ending pages read (CC-27b D6,
 * D8): the caller, the account they act in (the switcher's choice, as `loadViewer` reads it), their
 * role on it, and that account's records. The role
 * is the session's own `member_role`, read before any service-role read of the account's records.
 */
import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { ownPersonalAccountId } from '../../billing/owner';
import { supabaseAdmin } from '../../supabase/admin';
import { sessionUser } from '../../supabase/session-user';
import { hashMailAddress, mailPepper } from '../mail/address-hash';
import { seedDefaultAlertRules } from '../monitor/alert-defaults';
import { supabaseCheckReader } from '../pipeline/load';
import { accountFrameFn } from '../sprint-flags';
import type { Viewer } from '../view/account';
import type { Undeliverable } from '../view/settings';
import { readHeldAccount } from './frame';
import type { SeatRole } from './profile';
import { loadSettingsDataset, viewInput } from './settings-dataset';
import { viewerFor, type AccountViewer } from './viewer';
import type { FixtureDataset } from '@crawlmouse/types/v2';

export type SettingsPageRead =
  | { kind: 'signed_out' }
  /** No account to show: none, or several with no default among them. */
  | { kind: 'none' }
  | {
      kind: 'account';
      userId: string;
      /** The caller's own seat on the account, which `viewer` names too. */
      seatId: string;
      role: SeatRole;
      d: FixtureDataset;
      viewer: Viewer;
      billingEnd: string | null;
      subscriptionStatus: string | null;
      /** The accounts of the caller's active seats: what the rail's switcher lists. */
      accounts: AccountViewer['accounts'];
      /**
       * The caller's own personal account: the one their sign-in address and their deletion belong
       * to (docs/specs/v2/31-agency.md §5). It is `viewer.accountId` when that is the account
       * shown; null when the caller's seats name no one such account.
       */
      ownPersonalId: string | null;
      /** The reader's own address when mail to it is suppressed (CC-28 D7), else null. */
      undeliverable: Undeliverable | null;
      /** The account's tier now and its kind, as the viewer read them: which design a page draws. */
      tier: AccountViewer['tier'];
      accountKind: AccountViewer['account']['kind'];
    };

export async function readSettingsPage(now = new Date()): Promise<SettingsPageRead> {
  const { session, user } = await sessionUser();
  if (!user) return { kind: 'signed_out' };
  const admin = supabaseAdmin();
  const found = await viewerFor(session, user);
  if (found.kind !== 'viewer') return { kind: 'none' };
  const accountId = found.viewer.account.id;
  // With the frame on, the same `member_role` answer, from the call that read the viewer.
  const frame = accountFrameFn() ? await readHeldAccount(session, accountId) : undefined;
  const role = frame === undefined ? await memberRole(session, accountId) : frame?.member_role;
  if (role !== 'owner' && role !== 'account_manager' && role !== 'developer')
    return { kind: 'none' };
  const own = found.viewer.account.kind === 'personal' && role === 'owner';
  // The account's default alert rules exist before Settings or the trial screen reads them (Q13):
  // trial-ended says whether alerts by email stay on. No other read waits for them.
  const rulesReady = seedDefaultAlertRules(admin, accountId);
  const [personal, , { d, billingEnd, subscriptionStatus }, undeliverable] = await Promise.all([
    own ? null : ownPersonalAccountId(session, user.id),
    rulesReady,
    loadSettingsDataset(
      {
        session,
        admin,
        records: supabaseCheckReader(admin, { counted: true }),
        role,
        rulesReady,
        ...(frame === undefined ? {} : { frame }),
      },
      accountId,
      now,
    ),
    suppressionOf(admin, user.email ?? null),
  ]);
  return {
    kind: 'account',
    userId: user.id,
    seatId: found.viewer.seat.id,
    role,
    d: viewInput(d),
    // The viewer names the reader's seat: one that names none reads as the owner's, and the frame
    // took the owner's theme on these pages (and, until F-335, the owner's rail).
    viewer: {
      accountId,
      seatId: found.viewer.seat.id,
      userId: user.id,
      now: now.toISOString(),
    },
    billingEnd,
    subscriptionStatus,
    accounts: found.viewer.accounts,
    ownPersonalId: own ? accountId : personal?.ok ? personal.accountId : null,
    undeliverable,
    tier: found.viewer.tier,
    accountKind: found.viewer.account.kind,
  };
}

async function memberRole(session: SupabaseClient, accountId: string): Promise<unknown> {
  const { data, error } = await session.rpc('member_role', { p_account: accountId });
  if (error) throw new Error(`settings page: member_role failed: ${error.message}`);
  return data;
}

/**
 * Whether mail to `address` is suppressed, and why (`email_address_suppressed`, by the mailer's
 * peppered hash). Null for no address, and with no pepper: the hash cannot be made, so nothing can be
 * said either way.
 */
async function suppressionOf(
  admin: ReturnType<typeof supabaseAdmin>,
  address: string | null,
): Promise<Undeliverable | null> {
  const pepper = mailPepper();
  if (address === null || pepper === null) return null;
  const { data, error } = await admin.rpc('email_address_suppressed', {
    p_hash: hashMailAddress(pepper, address),
  });
  if (error) throw new Error(`settings page: email_address_suppressed failed: ${error.message}`);
  return data === 'hard_bounce' || data === 'complaint' ? { address, reason: data } : null;
}
