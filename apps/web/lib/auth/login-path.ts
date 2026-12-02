import { safeNextPath } from '../safe-next-path';

/**
 * Where a signed-out person is sent to sign in: `/login`, carrying the page they asked for as
 * `next`, so they come back to it rather than to the dashboard. `safeNextPath` is the only judge of
 * the target; one it refuses, or one that is itself a sign-in page, is dropped and the plain
 * `/login` remains. `__tests__/login-return-scan.test.ts` fails on a bare `/login` redirect.
 */
export function loginPath(path: string): '/login' | `/login?next=${string}` {
  const next = safeNextPath(path);
  if (next === null || /^\/login(?:[/?#]|$)/.test(next)) return '/login';
  return `/login?next=${encodeURIComponent(next)}`;
}
