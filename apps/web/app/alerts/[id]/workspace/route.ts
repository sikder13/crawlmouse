import { confirmParam, incidentLoginPath } from '@/components/v2/screens/alerts/incident-confirm';
import { checksPublicEnabled } from '@/lib/auth/flags';
import { sessionUser } from '@/lib/supabase/session-user';
import { refuse } from '@/lib/v2/account/route';
import { accountCookie } from '@/lib/v2/account/viewer-cookie';
import { incidentPageServed, readIncidentAs } from '@/lib/v2/monitor/incident-page';
import {
  incidentPath,
  isDocumentNavigation,
  isSpeculative,
} from '@/lib/v2/monitor/incident-workspace';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE = { 'cache-control': 'no-store' };

/** `accountCookie`'s fields as a `Set-Cookie` value, as the account switcher's route writes them. */
function setCookie(c: ReturnType<typeof accountCookie>): string {
  const attributes = [`Path=${c.path}`, `Max-Age=${c.maxAge}`];
  if (c.httpOnly) attributes.push('HttpOnly');
  attributes.push(`SameSite=${c.sameSite}`);
  if (c.secure) attributes.push('Secure');
  return [`${c.name}=${c.value}`, ...attributes].join('; ');
}

const seeOther = (location: string, headers: Record<string, string> = {}) =>
  new Response(null, { status: 303, headers: { ...NO_STORE, ...headers, location } });

/**
 * Acts in the account of the incident a link names, then opens it (issue #803). `/alerts/<id>` sends
 * a person here when the incident is one they may open in an account other than the one they act in,
 * because a page cannot set a cookie. The choice is recorded in the switcher's own cookie and nowhere
 * else, and nothing is written to the database.
 *
 * It answers only a browser opening it as a page, and decides that before the session is read. Any
 * other method is a 405; a prefetch, a prerender, a frame, an image or a fetch is an empty 204. The
 * router's own request is such a fetch, and an answer that is not the router's makes it open the
 * address as a page, which comes back here as a navigation. A browser that sends neither
 * `Sec-Fetch-Mode` nor `Sec-Fetch-Dest` cannot be told apart that way: its GET counts as opening the
 * page, unless it is marked a prefetch or a prerender.
 *
 * The layouts do not run for a route, so every check of the page is made again here. An incident the
 * caller may not open is one 404, the same as for an id that does not exist.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (req.method !== 'GET') {
    return new Response(null, { status: 405, headers: { ...NO_STORE, allow: 'GET' } });
  }
  if (isSpeculative(req.headers) || !isDocumentNavigation(req.headers)) {
    return new Response(null, { status: 204, headers: NO_STORE });
  }
  if (!checksPublicEnabled()) return refuse(404, 'not_found', {}, NO_STORE);
  if (!(await incidentPageServed())) return refuse(404, 'not_found', {}, NO_STORE);

  const { id } = await params;
  const url = new URL(req.url);
  const given = url.searchParams.getAll('confirm');
  const confirm = given.length > 1 ? given : given[0];
  const { session, user } = await sessionUser();
  if (!user) return seeOther(incidentLoginPath(id, confirm));

  const read = await readIncidentAs(user.id, async () => session, id);
  if (!read) return refuse(404, 'not_found', {}, NO_STORE);
  const secure = url.protocol === 'https:';
  return seeOther(incidentPath(id, confirmParam(confirm)), {
    'set-cookie': setCookie(accountCookie(read.site.accountId, secure)),
  });
}

// Next would answer OPTIONS itself, with a 204. It answers HEAD with GET, and a method with no
// handler here with an empty 405.
export { GET as OPTIONS };
