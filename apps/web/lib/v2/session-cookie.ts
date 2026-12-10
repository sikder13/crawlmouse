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

/**
 * The reader's address from the session cookie, read in the browser with no request: the header's
 * account button shows its first letter. `@supabase/ssr` writes the session as `base64-<base64url
 * JSON>` (or plain JSON in older versions), split into `.0`, `.1`… when long. Anything it cannot
 * read gives null, and the button shows a person icon instead.
 */
export function sessionEmail(cookieHeader: string | null | undefined): string | null {
  if (!cookieHeader) return null;
  const chunks = new Map<string, Map<number, string>>();
  for (const pair of cookieHeader.split(';')) {
    const m = COOKIE_PAIR.exec(pair);
    if (!m) continue;
    const name = m[1]!.trim();
    if (!SESSION_COOKIE.test(name)) continue;
    const dot = /\.(\d+)$/.exec(name);
    const base = dot ? name.slice(0, dot.index) : name;
    const parts = chunks.get(base) ?? new Map<number, string>();
    parts.set(dot ? Number(dot[1]) : -1, m[2]!.trim());
    chunks.set(base, parts);
  }
  for (const parts of chunks.values()) {
    const raw = [...parts.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([, v]) => v)
      .join('');
    try {
      const value = decodeURIComponent(raw);
      const json = value.startsWith('base64-')
        ? atob(value.slice(7).replace(/-/g, '+').replace(/_/g, '/'))
        : value;
      const email: unknown = (JSON.parse(json) as { user?: { email?: unknown } })?.user?.email;
      if (typeof email === 'string' && email.includes('@')) return email;
    } catch {
      /* not a session this can read */
    }
  }
  return null;
}
