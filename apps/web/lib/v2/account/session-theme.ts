/**
 * The signed-in seat's theme on a page rendered per request outside the account shell (F-292):
 * the audit pages and the report page. It is cosmetic, so it can never fail a page.
 *
 * With it comes the time zone of that seat's account, for the page's times (#653): `sessionSeat`
 * embeds it in the one read of the seats, so an audit page that shows it sends no call of its own.
 *
 * What it reads: the session's user (`auth.getUser()`, unless the page passes the user it already
 * has), the switcher cookie (`cm_account`), and the caller's active seats (`seats.id, account_id,
 * role, theme`, through the caller's own client). It chooses the seat as the viewer does
 * (`pickSeat`): the switcher's account, else the only seat, else the landing seat. Only that last
 * case reads more, the reads `landingSeat` makes: `users.default_account_id` (service role), and, for
 * an owner of other accounts, those accounts' kinds and whether the personal one has a site. Any
 * error, a missing user, or rows that do not parse give null: no theme, the device decides. It never
 * throws.
 *
 * The public report (`/r/<slug>`, served by `app/v2-report/[slug]`) is cached and does not call it
 * (`app/v2-report/[slug]/page.test.tsx`).
 */
import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { cookies } from 'next/headers';
import { z } from 'zod';
import { ThemeSchema } from '@crawlmouse/types/v2';
import { supabaseServer } from '../../supabase/server';
import { ACCOUNT_COOKIE, chosenAccount } from './viewer-cookie';
import { knownZone } from '../../auth/schedule';
import { pickSeat, SeatRow, type SeatDeps } from './seat-pick';
import { supabaseAdmin } from '../../supabase/admin';

type Theme = z.infer<typeof ThemeSchema>;

/** What a page takes from the reader's seat: its theme, and its account's time zone. */
export interface SessionSeat {
  theme: Theme | null;
  /** Null for a reader with no seat to act in, and when the account's zone was not read. */
  zone: string | null;
}

const NO_SEAT: SessionSeat = { theme: null, zone: null };

/** The account behind each seat, by the seat's own key: `accounts` is reached by others too. */
const SEAT_COLUMNS =
  'id, account_id, role, theme, accounts!seats_account_id_fkey(timezone)' as const;

/** A row whose account is missing or unreadable keeps its theme, and has no zone. */
const ZonedSeatRow = SeatRow.extend({
  accounts: z.object({ timezone: z.string() }).nullable().catch(null),
});

/**
 * The theme and zone of the seat `userId` acts in, chosen as the viewer chooses it (`pickSeat`: the
 * switcher's account, else the only seat, else the landing seat); neither when there is none, or on
 * any error.
 */
export async function seatFor(
  deps: SeatDeps,
  userId: string,
  chosen: string | null,
): Promise<SessionSeat> {
  try {
    const { data, error } = await deps.session
      .from('seats')
      .select(SEAT_COLUMNS)
      .eq('user_id', userId)
      .eq('status', 'active');
    if (error) return NO_SEAT;
    const rows = z.array(ZonedSeatRow).safeParse(data);
    if (!rows.success) return NO_SEAT;
    const seat = await pickSeat(deps, userId, rows.data, chosen);
    if (!seat) return NO_SEAT;
    const timezone = rows.data.find((r) => r.id === seat.id)?.accounts?.timezone;
    return { theme: seat.theme, zone: timezone === undefined ? null : knownZone(timezone) };
  } catch {
    return NO_SEAT;
  }
}

/** The theme alone of the seat `seatFor` gives. */
export const seatThemeFor = async (
  deps: SeatDeps,
  userId: string,
  chosen: string | null,
): Promise<Theme | null> => (await seatFor(deps, userId, chosen)).theme;

/** The session's seat theme, or null (`sessionSeat`). */
export const sessionTheme = async (known?: KnownSession): Promise<Theme | null> =>
  (await sessionSeat(known)).theme;

/** The session client and user a page has already read, so they are not read twice. */
interface KnownSession {
  session: SupabaseClient;
  user: { id: string } | null;
}

/**
 * The session's seat theme and zone: data, which the page hands to `SeatTheme` (a lib module imports
 * no v2 component) and to its views.
 */
export async function sessionSeat(known?: KnownSession): Promise<SessionSeat> {
  try {
    let session = known?.session;
    let user = known?.user ?? null;
    if (!known) {
      const client = await supabaseServer();
      session = client;
      user = (await client.auth.getUser()).data.user;
    }
    if (!session || !user) return NO_SEAT;
    const chosen = chosenAccount((await cookies()).get(ACCOUNT_COOKIE)?.value);
    return await seatFor({ session, admin: supabaseAdmin() }, user.id, chosen);
  } catch {
    return NO_SEAT;
  }
}
