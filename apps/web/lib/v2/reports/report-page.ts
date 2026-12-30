/**
 * What `/reports/[id]` opens for the request being served (issue #733): the caller's session, who they
 * are, and the proof page the address names. The layout and the page both ask, and React's `cache`
 * answers the second one from the first within a request, the stored document's read included. It
 * writes nothing and records no event: the page records `proof_viewed`.
 */
import 'server-only';
import { cache } from 'react';
import { supabaseAdmin } from '../../supabase/admin';
import { supabaseServer } from '../../supabase/server';
import { isId } from '../account/route';
import { memberProof } from './share-proof';
import { supabaseShareFiles } from './share-store';

/**
 * `proof` is null when the report is not the caller's to open: a malformed id, or any reason
 * `memberProof` gives null for. It is null for a signed-out caller too (`user` null), with no report
 * read.
 */
export const openReport = cache(async (id: string) => {
  const session = await supabaseServer();
  const {
    data: { user },
  } = await session.auth.getUser();
  if (!user || !isId(id)) return { session, user, proof: null };
  const admin = supabaseAdmin();
  const proof = await memberProof({ session, admin, files: supabaseShareFiles(admin) }, id);
  return { session, user, proof };
});
