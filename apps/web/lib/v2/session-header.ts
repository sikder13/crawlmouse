/**
 * Who a page's header is for (RC-02, F-008): one answer for a person on every page, so the result,
 * the kept pages and the home cannot disagree about whether the same person is signed in.
 *
 * Two ways in, for the two ways a page is rendered:
 *
 * - A page rendered per request reads the session on the server, with `readSessionHeader()`
 *   (`lib/v2/account/session-header-read.ts`, server only). That is `sessionHeaderOf` over the
 *   viewer, and it carries the seat's theme (F-101).
 * - A prerendered page (the v2 home, `/v2-home`; the kept pages) is the same HTML for everyone, so
 *   it cannot. A client island there reads `document.cookie` with `hasSessionCookie`. That is a hint,
 *   not a check: it says a Supabase session cookie is present, and `/dashboard` still decides who
 *   the person is, sending a stale session to sign-in. It carries no theme.
 *
 * Nothing here holds an email, an account id or an account name, so a header built from it cannot
 * show one person's details to another, whatever caches the page.
 *
 * This module has no server-only import, so a client component may import it. It names no label:
 * the header's entry for each state is the shell's own (`LOG_IN` signed out, the account rail's
 * first entry signed in), so the words stay where the shell keeps them.
 */
import type { z } from 'zod';
import type { ThemeSchema } from '@crawlmouse/types/v2';
import type { ViewerResult } from './account/viewer-read';
import { hasSessionCookie } from './session-cookie';

type Theme = z.infer<typeof ThemeSchema>;

export type SessionHeader =
  | { kind: 'signed_out' }
  | {
      kind: 'signed_in';
      /** The seat's theme; null where it is not known (a hint, or a person with no account). */
      theme: Theme | null;
    };

export const SIGNED_OUT: SessionHeader = Object.freeze({ kind: 'signed_out' });

/**
 * The header for a viewer (`loadViewer`). A person signed in with no v2 account, or with several and
 * none chosen, is still signed in: their header offers the dashboard, which tells them what to do.
 */
export function sessionHeaderOf(viewer: ViewerResult): SessionHeader {
  switch (viewer.kind) {
    case 'signed_out':
      return SIGNED_OUT;
    case 'no_account':
    case 'ambiguous':
      return { kind: 'signed_in', theme: null };
    case 'viewer':
      return { kind: 'signed_in', theme: viewer.viewer.seat.theme };
  }
}

export { hasSessionCookie };

/** The header a prerendered page shows once it can read the cookies: no theme, as said above. */
export const sessionHeaderFromCookies = (cookieHeader: string | null | undefined): SessionHeader =>
  hasSessionCookie(cookieHeader) ? { kind: 'signed_in', theme: null } : SIGNED_OUT;
