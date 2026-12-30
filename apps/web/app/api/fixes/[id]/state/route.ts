import { checksPublicEnabled } from '@/lib/auth/flags';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { supabaseServer } from '@/lib/supabase/server';
import { captureFor } from '@/lib/v2/account/events';
import { fixState } from '@/lib/v2/account/fixes';
import { supabaseFixesStore } from '@/lib/v2/account/fixes-store';
import { isId, notFound, refuse } from '@/lib/v2/account/route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * A fix's state after Mark done (note 023), which the fix page reads when the mark is made and again
 * while its re-check runs: a 404 with V2_CHECKS_PUBLIC unset, for a fix that is not the caller's and
 * for no such fix; 402 `fixesVisible` for a fix the tier does not see. `?check=` names the audit the
 * page shows, whose run gives the re-check's time, and `?zone=` the time zone the page
 * shows its times in (lib/v2/account/fixes.ts `fixState`).
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!checksPublicEnabled()) return notFound();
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

  const query = new URL(req.url).searchParams;
  const check = query.get('check');
  return fixState(
    {
      session: sb,
      store: supabaseFixesStore(supabaseAdmin()),
      capture: captureFor(req),
      now: () => new Date(),
    },
    { fixId: id, userId: user.id },
    check !== null && isId(check) ? check : null,
    query.get('zone'),
  );
}
