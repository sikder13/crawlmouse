import { checksPublicEnabled, pipelineEnabled } from '@/lib/auth/flags';
import { isCrawlPaused } from '@/lib/crawl-pause';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { supabaseServer } from '@/lib/supabase/server';
import { captureFor } from '@/lib/v2/account/events';
import { supabaseFixesStore } from '@/lib/v2/account/fixes-store';
import { retest } from '@/lib/v2/account/retest';
import { isId, notFound, readBody, refuse } from '@/lib/v2/account/route';
import { supabaseRequestRecheck } from '@/lib/v2/account/sites-store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Retest a fix (S-14): marks it done when it can be and queues a `fix_recheck` of its site, whose
 * result the fix proof card shows. A 404 with V2_CHECKS_PUBLIC unset, for a fix that is not the
 * caller's and for no such fix; 503 while crawls are paused or the pipeline is off; 402
 * `fixProofs` when Free's one proof per site is already another fix's. Any member whose seat covers
 * the fix's site may retest it, as for Mark done.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!checksPublicEnabled()) return notFound();
  if (isCrawlPaused()) return refuse(503, 'paused');
  if (!pipelineEnabled()) return refuse(503, 'unavailable');

  const sb = await supabaseServer();
  const {
    data: { user },
  } = await sb.auth.getUser();
  if (!user) return refuse(401, 'auth_required');
  const { id } = await params;
  if (!isId(id)) return notFound();
  const { data: member, error } = await sb.rpc('is_member_for_fix', { p_fix: id });
  if (error) throw new Error(`is_member_for_fix failed: ${error.message}`);
  if (member !== true) return notFound();

  const admin = supabaseAdmin();
  const body = await readBody(req);
  return retest(
    {
      session: sb,
      store: supabaseFixesStore(admin),
      capture: captureFor(req),
      now: () => new Date(),
      requestRecheck: supabaseRequestRecheck(admin),
    },
    { fixId: id, userId: user.id },
    body?.kind ?? 'json',
  );
}
