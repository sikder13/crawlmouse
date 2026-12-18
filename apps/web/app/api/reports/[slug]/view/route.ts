import { NextResponse } from 'next/server';
import { captureServerEvent, visitorDistinctId } from '@/lib/analytics-server';
import { checksPublicEnabled } from '@/lib/auth/flags';
import { getClientIp } from '@/lib/client-ip';
import { REPORT_VIEWS_PER_IP_PER_HOUR } from '@/lib/limits';
import { checkRateLimit } from '@/lib/rate-limit';
import { isReportGoneEitherKind } from '@/lib/report-visibility';
import { getPublicReport } from '@/lib/reports';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { supabaseServer } from '@/lib/supabase/server';
import { isV2Snapshot } from '@/lib/v2/reports/snapshot';
import {
  encodeShareRef,
  refOf,
  sendShareViewed,
  viewerIsOwner,
  SHARE_REF_COOKIE,
  SHARE_REF_SECONDS,
} from '@/lib/v2/reports/share-events';
import { shareStateOf, supabaseShareControlStore } from '@/lib/v2/reports/share-control';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const HOUR_MS = 60 * 60 * 1000;
/** A report slug's characters (`newReportSlug`, and the rewrite's `:slug`). */
const SLUG = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * One view of a shared report (CC-29 Q14), posted by the report page's beacon, because the page is
 * cached and cannot count a view as it renders. A 404 with V2_CHECKS_PUBLIC off. Each call costs the
 * caller's per-IP bucket; a live report answers 204 and sends one `report_viewed {kind}` through
 * `captureServerEvent`, which sends it only when the request's cookies allow it. A gone, missing or
 * malformed report is a 404, with no event.
 */

/**
 * S-13: one `share_viewed` for a share view by someone who is not on the report's account, with
 * whether the link had expired or been revoked. Never throws, and never changes the answer.
 */
async function shareViewed(
  req: Request,
  accountId: string | null,
  flags: { expired: boolean; revoked: boolean },
): Promise<void> {
  try {
    const who = await viewerIsOwner(await supabaseServer(), supabaseAdmin(), accountId);
    if (who.owner) return;
    await sendShareViewed(req.headers.get('cookie'), accountId, {
      kind: 'public_link',
      expired: flags.expired,
      revoked: flags.revoked,
      viewer_signed_in: who.signedIn,
    });
  } catch {
    // An event never decides the answer.
  }
}

export async function POST(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  if (!checksPublicEnabled()) return new Response(null, { status: 404 });
  const { slug } = await params;
  if (!SLUG.test(slug)) return new Response(null, { status: 404 });

  const rl = await checkRateLimit(
    `report-view:ip:${getClientIp(req)}`,
    REPORT_VIEWS_PER_IP_PER_HOUR,
    HOUR_MS,
  );
  if (!rl.allowed) return NextResponse.json({ error: 'rate_limited' }, { status: 429 });

  const report = await getPublicReport(slug);
  // S-13: a share view (`?share=1`, from the share page's beacon) remembers the arrival in an
  // HttpOnly cookie, so a later first login can send `share_signup {ref, kind}`. The cookie holds
  // the referral code and the kind only, never the slug.
  const url = new URL(req.url);
  const share = url.searchParams.get('share') === '1';
  const remember = (res: Response): Response => {
    if (!share) return res;
    const value = encodeShareRef({ ref: refOf(url.search), kind: 'public_link' });
    res.headers.append(
      'Set-Cookie',
      `${SHARE_REF_COOKIE}=${value}; Path=/; Max-Age=${SHARE_REF_SECONDS}; HttpOnly; Secure; SameSite=Lax`,
    );
    return res;
  };
  if (report === null) return new Response(null, { status: 404 });
  const accountOf = async (): Promise<string | null> => {
    const owner = await supabaseAdmin()
      .from('public_reports')
      .select('account_id')
      .eq('slug', slug)
      .maybeSingle();
    return (owner.data as { account_id: string | null } | null)?.account_id ?? null;
  };
  if (isReportGoneEitherKind(report)) {
    // A hidden or taken-down v2 link is still a share view; it is remembered and counted as revoked.
    if (share && isV2Snapshot(report.report_snapshot)) {
      await shareViewed(req, await accountOf().catch(() => null), {
        expired: false,
        revoked: true,
      });
      return remember(new Response(null, { status: 204 }));
    }
    return new Response(null, { status: 404 });
  }
  if (share) {
    const state = shareStateOf(
      await supabaseShareControlStore(() => supabaseAdmin()).read(slug),
      false,
      new Date(),
    );
    if (!state.open) {
      await shareViewed(req, await accountOf().catch(() => null), {
        expired: state.expired,
        revoked: state.revoked,
      });
      return remember(new Response(null, { status: 204 }));
    }
  }

  // The report's account, so the event of an internal account's report is marked (CC-38 D3); the
  // cached row above does not carry it. A failed read sends the event unmarked rather than none.
  const accountId = await accountOf();
  if (share && isV2Snapshot(report.report_snapshot))
    await shareViewed(req, accountId, { expired: false, revoked: false });

  const cookie = req.headers.get('cookie');
  await captureServerEvent(cookie, {
    event: 'report_viewed',
    // The viewer, when their browser's consented cookie names them (CC-41 D1); else the report.
    distinctId: visitorDistinctId(cookie, null, `report:${slug}`),
    accountId,
    properties: { kind: isV2Snapshot(report.report_snapshot) ? 'v2' : 'v1' },
  });
  return remember(new Response(null, { status: 204 }));
}
