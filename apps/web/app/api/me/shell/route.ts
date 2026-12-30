import { checksPublicEnabled } from '@/lib/auth/flags';
import { supabaseServer } from '@/lib/supabase/server';
import { notFound } from '@/lib/v2/account/route';
import { viewerFor } from '@/lib/v2/account/viewer';
import { viewerShell } from '@/lib/v2/view/account-shell';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * The signed-in reader's menu and account switcher, which the error page asks for: it runs in the
 * browser after a page failed, and holds no account of its own (issue #642). It only reads, and only
 * what the reader's own seats give (`viewerFor`). A 404 with V2_CHECKS_PUBLIC unset, for a caller who
 * is not signed in, and for one with no account to act in.
 */
export async function GET() {
  if (!checksPublicEnabled()) return notFound();
  const session = await supabaseServer();
  const {
    data: { user },
  } = await session.auth.getUser();
  if (!user) return notFound();
  const found = await viewerFor(session, user);
  if (found.kind !== 'viewer') return notFound();
  return Response.json(viewerShell(found.viewer), { headers: { 'cache-control': 'no-store' } });
}
