import { z } from 'zod';
import { checksPublicEnabled } from '@/lib/auth/flags';
import { seeOther } from '@/lib/billing/request-body';
import { inngest } from '@/lib/inngest';
import { checkRateLimit } from '@/lib/rate-limit';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { supabaseServer } from '@/lib/supabase/server';
import { isFormRequest, notFound, refuse } from '@/lib/v2/account/route';
import { FEEDBACK_KINDS, FEEDBACK_MESSAGE_MAX } from '@/lib/v2/copy/feedback';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Messages one person may send a day. */
const FEEDBACK_PER_USER_PER_DAY = 10;

const Body = z.strictObject({
  message: z.string().trim().min(1).max(FEEDBACK_MESSAGE_MAX),
  kind: z.enum(FEEDBACK_KINDS).optional(),
});

/**
 * The account shell's Feedback form (issue #499). It takes the contact form's path to our inbox: a
 * contact_requests row, then `email.requested` naming the row, never the message or the address. The
 * address is the session's own, and `sites` stays null, as feedback has none. A 404 without
 * V2_CHECKS_PUBLIC, since the mailer that sends the row and the purge that deletes it register with it.
 *
 * The Feedback button pressed without script posts an empty form here. It is answered with the
 * status page, which gives the support address; nothing is read or stored.
 */
export async function POST(req: Request) {
  if (isFormRequest(req)) return seeOther('/status');
  if (!checksPublicEnabled()) return notFound();
  const sb = await supabaseServer();
  const {
    data: { user },
  } = await sb.auth.getUser();
  if (!user?.email) return refuse(401, 'auth_required');

  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return refuse(400, 'invalid');
  const { message, kind } = parsed.data;

  const limit = await checkRateLimit(`feedback:user:${user.id}`, FEEDBACK_PER_USER_PER_DAY, DAY_MS);
  if (!limit.allowed) return refuse(429, 'rate_limited');

  const { data, error } = await supabaseAdmin()
    .from('contact_requests')
    .insert({ email: user.email, note: kind ? `Kind: ${kind}\n\n${message}` : message })
    .select('id')
    .single();
  if (error) throw new Error(`contact_requests insert failed: ${error.message}`);
  const contactId = (data as { id: string }).id;
  await inngest.send({
    id: `email.requested:feedback:${contactId}`,
    name: 'email.requested',
    data: { template: 'feedback', contactId },
  });
  return Response.json({ ok: true });
}
