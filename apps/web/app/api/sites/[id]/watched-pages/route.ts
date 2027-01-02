import { safeFetch } from '@crawlmouse/engine/v2/pipeline';
import * as Sentry from '@sentry/nextjs';
import { z } from 'zod';
import { checksPublicEnabled } from '@/lib/auth/flags';
import { isCrawlPaused } from '@/lib/crawl-pause';
import { WATCHED_ADD_CHECKS_PER_SITE_PER_HOUR } from '@/lib/limits';
import { checkRateLimit } from '@/lib/rate-limit';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { supabaseServer } from '@/lib/supabase/server';
import { isId, notFound, refuse } from '@/lib/v2/account/route';
import { readSite } from '@/lib/v2/account/sites';
import { viewerFor } from '@/lib/v2/account/viewer';
import {
  addWatchedPage,
  readWatchedPages,
  removeWatchedPage,
  WATCHED_PAGES_MAX,
} from '@/lib/v2/account/watched-pages';
import { WATCHED_PAGES_COPY } from '@/lib/v2/copy/watched-pages';
import { addressToAdd } from '@/lib/v2/monitor/page-spelling';
import { pageAddress, WATCHED_PATH_MAX } from '@/lib/v2/monitor/watched-page-address';
import { monitoringUiOn } from '@/lib/v2/sprint-switch';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string }> };

const SAY = WATCHED_PAGES_COPY.answers;
const LABEL_MAX = 120;
/** Room for the longest address and label with every character escaped. */
const BODY_MAX = 16 * 1024;
/** How long a reported error may take to reach Sentry before the 500 is answered. */
const REPORT_FLUSH_MS = 2000;

const AddBody = z.strictObject({ url: z.string(), label: z.string().nullish() });
const RemoveBody = z.strictObject({ id: z.string().refine(isId) });

const say = (status: number, code: string, message: string): Response =>
  refuse(status, code, { message });

/**
 * The site and the seat acting on it, or the refusal: 401 to a caller who is not signed in, and 404
 * with V2_MONITORING_UI off for the caller. The site has to be a live one of the account the caller
 * acts in: a malformed id, a removed site, one the seat does not cover and one of another account are
 * the same 404. Each handler answers 404 with V2_CHECKS_PUBLIC unset before it calls this.
 */
async function access({ params }: Context) {
  const session = await supabaseServer();
  const {
    data: { user },
  } = await session.auth.getUser();
  if (!user) return refuse(401, 'auth_required');
  if (!monitoringUiOn(user.id)) return notFound();

  const { id } = await params;
  if (!isId(id)) return notFound();
  const { data: member, error } = await session.rpc('is_member_for_site', { p_site: id });
  if (error) throw new Error(`is_member_for_site failed: ${error.message}`);
  if (member !== true) return notFound();
  const [site, acting] = await Promise.all([readSite(session, id), viewerFor(session, user)]);
  if (site === null || site.removed_at !== null) return notFound();
  if (acting.kind !== 'viewer' || acting.viewer.account.id !== site.account_id) return notFound();
  return { session, site, viewer: acting.viewer };
}

/** The request's JSON, undefined where it is not JSON; or null once it is over BODY_MAX. */
async function readJson(req: Request): Promise<{ value: unknown } | null> {
  if (Number(req.headers.get('content-length') ?? 0) > BODY_MAX) return null;
  const chunks: Uint8Array[] = [];
  let total = 0;
  const reader = req.body?.getReader();
  for (;;) {
    const part = await reader?.read();
    if (!part || part.done) break;
    total += part.value.byteLength;
    if (total > BODY_MAX) {
      // Not waited for: the cancel of a cloned body settles only once every copy is cancelled.
      void reader?.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(part.value);
  }
  try {
    return { value: JSON.parse(Buffer.concat(chunks).toString('utf8')) };
  } catch {
    return { value: undefined };
  }
}

/** Runs a handler; a fault is reported and answered with a plain sentence. */
async function answered(run: () => Promise<Response>): Promise<Response> {
  try {
    return await run();
  } catch (err) {
    Sentry.captureException(err, { tags: { route: 'api/sites/[id]/watched-pages' } });
    // The function may freeze once it has answered, with the report unsent.
    await Sentry.flush(REPORT_FLUSH_MS);
    return say(500, 'error', SAY.error);
  }
}

/** The path and query of an address, its trailing slash kept. */
function pathOf(url: string): string {
  const { pathname, search } = new URL(url);
  return `${pathname}${search}`;
}

const HOUR_MS = 60 * 60 * 1000;

/** Whether a page being added may be asked for now. A count that cannot be read refuses it. */
async function mayAsk(siteId: string): Promise<boolean> {
  if (isCrawlPaused()) return false;
  const key = `watched-add:site:${siteId}`;
  const limit = WATCHED_ADD_CHECKS_PER_SITE_PER_HOUR;
  return (await checkRateLimit(key, limit, HOUR_MS, { failClosed: true })).allowed;
}

/** The site's watched pages (issue #696), for any seat that covers it. */
export async function GET(_req: Request, ctx: Context) {
  if (!checksPublicEnabled()) return notFound();
  return answered(async () => {
    const on = await access(ctx);
    if (on instanceof Response) return on;
    const pages = await readWatchedPages(on.session, on.site.id);
    return Response.json({ pages, limit: WATCHED_PAGES_MAX });
  });
}

/**
 * Adds one page, `{url, label?}`, for the owner on Pro or Agency. A page already watched answers
 * `added: false` and stores nothing. Once nothing refuses it, the page is asked for (issue #808): it is
 * stored at the spelling the site serves (`addressToAdd`), with what it answered, whatever that was. It
 * is not asked while crawling is paused, or past the site's hourly count of these. `servedAt` is the path
 * it is stored at, given where that is not the spelling typed.
 */
export async function POST(req: Request, ctx: Context) {
  if (!checksPublicEnabled()) return notFound();
  return answered(async () => {
    const on = await access(ctx);
    if (on instanceof Response) return on;
    const { session, site, viewer } = on;
    if (viewer.seat.role !== 'owner') return say(403, 'not_owner', SAY.not_owner);
    if (viewer.tier === 'free') return say(402, 'upgrade_required', SAY.upgrade_required);

    const json = await readJson(req);
    if (json === null) return say(413, 'too_large', SAY.too_large);
    const body = AddBody.safeParse(json.value);
    if (!body.success) return say(400, 'invalid', SAY.invalid);
    const label = body.data.label?.trim() || null;
    // Postgres counts characters where a string's length counts UTF-16 units, so this is no looser.
    if (label !== null && label.length > LABEL_MAX) {
      return say(400, 'label_too_long', SAY.label_too_long(LABEL_MAX));
    }
    if (label?.includes('\0')) return say(400, 'invalid', SAY.invalid);
    const address = pageAddress(body.data.url, site.host);
    if (!address.ok) {
      const { why } = address;
      if (why === 'too_long') return say(400, why, SAY.too_long(WATCHED_PATH_MAX));
      return say(400, why, why === 'other_host' ? SAY.other_host(site.host) : SAY[why]);
    }

    const exists = () => Response.json({ added: false, code: 'exists', message: SAY.exists });
    const full = () => say(409, 'full', SAY.full(WATCHED_PAGES_MAX));
    // Read first: the database counts a site's pages before it sees that this one is there already.
    const pages = await readWatchedPages(session, site.id);
    if (pages.some((p) => p.path === address.path)) return exists();
    if (pages.length >= WATCHED_PAGES_MAX) return full();
    const { url, status } = await addressToAdd(session, safeFetch, site, address, () =>
      mayAsk(site.id),
    );
    const added = await addWatchedPage(supabaseAdmin(), {
      site_id: site.id,
      account_id: site.account_id,
      created_by: viewer.seat.id,
      url,
      path: address.path,
      label,
      // Its words and crawlers are the next look's to read.
      ...(status === null
        ? {}
        : {
            last_state: { status, words: null, crawlers: {} },
            last_status: status,
            last_checked_at: new Date().toISOString(),
          }),
    });
    if (added.outcome === 'exists') return exists();
    if (added.outcome === 'full') return full();
    const servedAt = pathOf(url) === pathOf(address.url) ? {} : { servedAt: pathOf(url) };
    return Response.json({ added: true, page: added.page, ...servedAt }, { status: 201 });
  });
}

/** Removes one page of this site, `{id}`, for the owner on any plan. */
export async function DELETE(req: Request, ctx: Context) {
  if (!checksPublicEnabled()) return notFound();
  return answered(async () => {
    const on = await access(ctx);
    if (on instanceof Response) return on;
    if (on.viewer.seat.role !== 'owner') return say(403, 'not_owner', SAY.not_owner);

    const json = await readJson(req);
    if (json === null) return say(413, 'too_large', SAY.too_large);
    const body = RemoveBody.safeParse(json.value);
    if (!body.success) return say(400, 'invalid', SAY.invalid);
    const removed = await removeWatchedPage(supabaseAdmin(), on.site.id, body.data.id);
    return removed
      ? Response.json({ removed: true })
      : say(404, 'page_not_found', SAY.page_not_found);
  });
}
