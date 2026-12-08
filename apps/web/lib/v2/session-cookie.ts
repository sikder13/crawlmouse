/**
 * Whether the browser holds a Supabase session cookie: the hint a prerendered page's header reads
 * (`session-header.ts` explains why it is a hint). It imports nothing, so a public page's client
 * island can use it without reaching the viewer read.
 */
/**
 * The name `@supabase/ssr` gives the session cookie: `sb-<project ref>-auth-token`, split into
 * `.0`, `.1`… when it is long. The PKCE verifier (`…-auth-token-code-verifier`) is not a session.
 */
const SESSION_COOKIE = /^sb-[a-z0-9]+-auth-token(?:\.\d+)?$/;

/** One `name=value` pair of a cookie header: the name is everything before the first `=`. */
const COOKIE_PAIR = /^([^=]*)=(.*)$/s;

/**
 * Whether a `Cookie` header (or `document.cookie`) holds a non-empty Supabase session cookie. A hint
 * for a prerendered page's header only: see the module comment.
 */
export function hasSessionCookie(cookieHeader: string | null | undefined): boolean {
  if (!cookieHeader) return false;
  return cookieHeader.split(';').some((pair) => {
    const m = COOKIE_PAIR.exec(pair);
    return m !== null && m[2]!.trim() !== '' && SESSION_COOKIE.test(m[1]!.trim());
  });
}
