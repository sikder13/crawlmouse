import { NextResponse, type NextFetchEvent, type NextRequest } from 'next/server';
import { CONSENT_REQUIRED_COOKIE, isConsentRequiredCountry } from '@/lib/consent';
import { reportRefusal, reportedMethod, type Refusal } from '@/lib/security/refusal-event';
import { isApiPath, isStateChanging, policyForPath } from '@/lib/security/route-policy';
import { isCrossSite, isJsonBody, isSameOrigin } from '@/lib/security/same-origin';
import {
  CallRecorder,
  REQUEST_ID_HEADER,
  loadOf,
  saysPrefetch,
  supabaseCounterEnabled,
} from '@/lib/supabase/call-recorder';
import { countedCreateClient, updateSession } from '@/lib/supabase/middleware';
import { checksPublicEnabled, pipelineEnabled, v2PublicPagesEnabled } from '@/lib/auth/flags';
import { billingV2Enabled } from '@/lib/billing/flags';
import {
  apiGoneBody,
  cutoverOf,
  gonePageHtml,
  type CutoverFlag,
  type CutoverMatch,
} from '@/lib/v2/cutover';
import { isRewriteTarget, REWRITE_HEADER, rewriteOf, type RewriteFlag } from '@/lib/v2/rewrites';

/**
 * API requests: a state change to a route the registry guards (lib/security/route-policy.ts) is
 * refused here, before the route runs, when its origin fails the route's rule (403) or, for a route
 * that reads JSON, when the body is not declared JSON (415). A state change to a path that reaches no
 * registered route, or does not decode, is refused too (404), so a spelling the lookup does not
 * understand fails closed. Every other API request passes through untouched: no session refresh, no
 * cookie.
 */
export function guardApi(req: NextRequest, report: (r: Refusal) => void): NextResponse {
  if (!isStateChanging(req.method)) return passApi(req);
  const policy = policyForPath(req.nextUrl.pathname);
  const refuse = (reason: Refusal['reason'], status: Refusal['status'], body: object) => {
    report({
      reason,
      route: policy?.route ?? '(none)',
      class: policy?.class ?? 'none',
      method: reportedMethod(req.method),
      status,
    });
    return NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
  };
  if (!policy) return refuse('no_route', 404, { error: 'Not found', code: 'not_found' });
  const origin = req.nextUrl.origin;
  if (
    (policy.origin === 'strict' && !isSameOrigin(req, origin)) ||
    (policy.origin === 'lenient' && isCrossSite(req, origin))
  ) {
    return refuse('cross_site', 403, { error: 'Cross-site request refused', code: 'cross_site' });
  }
  if (policy.jsonBody && !isJsonBody(req)) {
    return refuse('not_json', 415, {
      error: 'Send the request body as JSON',
      code: 'unsupported_media_type',
    });
  }
  return passApi(req);
}

/** Untouched, but for the request id the staging call counter adds for the route to read. */
const passApi = (req: NextRequest): NextResponse =>
  supabaseCounterEnabled() ? NextResponse.next({ request: req }) : NextResponse.next();

const REPORT_IMAGE = /^\/r\/[^/]+\/opengraph-image\/?$/;

/**
 * Edge request handler. API paths go to guardApi only. For pages, order matters: refresh the
 * Supabase session FIRST (middleware is a write-allowed context, so a logged-in visitor's rotated
 * tokens are persisted here — the durable half of the CRAWLMOUSE-7/-8 /dashboard fix), THEN layer the
 * consent cookie + the X-Robots rule onto the SAME response. Those layers are purely additive, so
 * they never clobber the refreshed auth cookies. `refresh` and `report` are injected in tests.
 */
export async function handleEdge(
  req: NextRequest,
  refresh: (req: NextRequest) => Promise<NextResponse> = updateSession,
  report: (r: Refusal) => void = (r) => void reportRefusal(r),
): Promise<NextResponse> {
  // A retired v1 address whose flags are all on is answered here, page or API, before anything else
  // reads the request (lib/v2/cutover.ts): its v1 page or route is not reached.
  const retired = cutoverOf(req.nextUrl.pathname);
  if (retired !== null && retired.row.flags.every((f) => FLAG_ON[f]())) {
    return cutoverAnswer(req, retired);
  }

  if (isApiPath(req.nextUrl.pathname)) return guardApi(req, report);

  // A rewrite target has no address of its own (lib/v2/rewrites.ts): no spelling of one is served,
  // and only the rewrite below may say a request was rewritten.
  if (isRewriteTarget(req.nextUrl.pathname)) return new NextResponse(null, { status: 404 });
  req.headers.delete(REWRITE_HEADER);
  const res = v2Rewrite(req, await refresh(req));

  // The embed badge is a widget, never a page to index. Report pages (/r/) get no header: each one's
  // robots meta decides (app/r/[slug]/page.tsx generateMetadata), so a claimed report can be indexed.
  // A report's share image (app/r/[slug]/opengraph-image.tsx) has no robots meta, so it keeps the
  // header and stays out of image search; social previews do not read it.
  const path = req.nextUrl.pathname;
  if (path.startsWith('/embed/') || REPORT_IMAGE.test(path)) {
    res.headers.set('X-Robots-Tag', 'noindex, nofollow, noarchive');
  }

  // Geo-gate non-essential analytics: tell the client whether this visitor's region (EU/EEA/UK)
  // requires prior opt-in consent before PostHog loads. Vercel sets x-vercel-ip-country in prod;
  // absent locally/off-Vercel -> '0' (US-first default). Non-httpOnly so the client can read it.
  const country = req.headers.get('x-vercel-ip-country');
  res.cookies.set(CONSENT_REQUIRED_COOKIE, isConsentRequiredCountry(country) ? '1' : '0', {
    path: '/',
    sameSite: 'lax',
    httpOnly: false,
    maxAge: 60 * 60 * 24,
  });

  return res;
}

/** Whether each v2 flag is on, read per request: `V2_REWRITES` rows name one, `V1_CUTOVER` rows several. */
const FLAG_ON: Readonly<Record<CutoverFlag | RewriteFlag, () => boolean>> = {
  pipeline: () => pipelineEnabled(),
  checksPublic: () => checksPublicEnabled(),
  billing: () => billingV2Enabled(),
  publicPages: () => v2PublicPagesEnabled(),
};

const NO_STORE = { 'Cache-Control': 'no-store' };

/**
 * A retired address's answer. A redirect keeps the query string. Every answer is no-store, so a
 * browser does not keep it past the rollback that undoes its row.
 */
function cutoverAnswer(req: NextRequest, { answer }: CutoverMatch): NextResponse {
  switch (answer.kind) {
    case 'redirect': {
      const res = NextResponse.redirect(
        new URL(`${answer.to}${req.nextUrl.search}`, req.url),
        answer.status,
      );
      res.headers.set('Cache-Control', 'no-store');
      return res;
    }
    case 'gone-page':
      return new NextResponse(gonePageHtml(), {
        status: 410,
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'X-Robots-Tag': 'noindex',
          ...NO_STORE,
        },
      });
    case 'gone-api':
      return NextResponse.json(apiGoneBody(answer.replacement), { status: 410, headers: NO_STORE });
    case 'not-found':
      return NextResponse.json(
        { error: 'Not found', code: 'not_found' },
        { status: 404, headers: NO_STORE },
      );
  }
}

/**
 * A path in `V2_REWRITES` is served by its v2 page while the row's flag is on (`FLAG_ON`). The rewrite carries
 * what the session refresh put on its response (the rotated auth cookies and the no-store headers
 * that must ride with them), the request headers the refresh updated, and the query string, so the
 * page reads the refreshed session as a v1 page would; and it marks the request as rewritten.
 */
function v2Rewrite(req: NextRequest, refreshed: NextResponse): NextResponse {
  const rewrite = rewriteOf(req.nextUrl.pathname);
  if (rewrite === null || !FLAG_ON[rewrite.flag]()) return refreshed;
  const headers = new Headers(req.headers);
  headers.set(REWRITE_HEADER, '1');
  const res = NextResponse.rewrite(new URL(`${rewrite.to}${req.nextUrl.search}`, req.url), {
    request: { headers },
  });
  for (const cookie of refreshed.cookies.getAll()) res.cookies.set(cookie);
  for (const name of ['cache-control', 'expires', 'pragma']) {
    const value = refreshed.headers.get(name);
    if (value !== null) res.headers.set(name, value);
  }
  return res;
}

export function middleware(req: NextRequest, event: NextFetchEvent): Promise<NextResponse> {
  const report = (r: Refusal) => event.waitUntil(reportRefusal(r));
  return supabaseCounterEnabled()
    ? countedEdge(req, event, report)
    : handleEdge(req, updateSession, report);
}

/**
 * handleEdge with the staging Supabase call counter on (lib/supabase/call-recorder.ts, issue #699).
 * The request gets an id of the server's own making, in place of any the caller sent; the server part
 * reads it from the forwarded request, and the browser from the response. The session refresh is
 * counted, and its line is written after the response, when a lab user made the request.
 */
async function countedEdge(
  req: NextRequest,
  event: NextFetchEvent,
  report: (r: Refusal) => void,
): Promise<NextResponse> {
  const { pathname } = req.nextUrl;
  const [, first = '', ...rest] = pathname.split('/');
  const requestId = crypto.randomUUID();
  const recorder = new CallRecorder({
    part: 'middleware',
    requestId,
    // The first segment, when it is a plain word: a path can hold an id or a token, and the server
    // part's line has the route.
    route: `/${/^[a-z-]*$/.test(first) ? first : ':first'}${rest.length > 0 ? '/:rest' : ''}`,
    load: loadOf(req.headers, isApiPath(pathname)),
    prefetch: saysPrefetch(req.headers) ? true : null,
    startedAt: performance.now(),
    totalFrom: 'request',
  });
  req.headers.set(REQUEST_ID_HEADER, requestId);
  const res = await handleEdge(req, (r) => updateSession(r, countedCreateClient(recorder)), report);
  res.headers.set(REQUEST_ID_HEADER, requestId);
  recorder.end();
  event.waitUntil(recorder.flush());
  return res;
}

// Every path but the PostHog reverse proxy (/ingest), the signed webhooks, Next internals and the
// favicon: pages for the session refresh and the consent cookie, the other API routes for guardApi,
// which /ingest and the webhooks do not need. The X-Robots rule above applies to /embed/ and to the
// report image path.
export const config = {
  matcher: ['/((?!ingest|api/webhooks/|_next/static|_next/image|favicon.ico).*)'],
};
