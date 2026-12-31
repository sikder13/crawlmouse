/**
 * What `/reports/[id]` opens for the request being served (issue #733): the caller's session, who they
 * are, and the proof page the address names. The layout and the page both ask, and React's `cache`
 * answers the second one from the first within a request, the stored document's read included. It
 * writes nothing and records no event: the page records `proof_viewed`. With V2_PROOF_REPORTS_V1 on, a
 * month's proof report (issue #647) is opened the same way, by `openProofReport`.
 */
import 'server-only';
import { cache } from 'react';
import { supabaseAdmin } from '../../supabase/admin';
import { sessionUser } from '../../supabase/session-user';
import { isId } from '../account/route';
import { readSettingsPage } from '../account/settings-pages';
import { viewAt } from '../view/account';
import { readProofEvidence } from './proof-evidence';
import { proofMonth, proofRecord } from './proof-record';
import { memberProof } from './share-proof';
import { supabaseShareFiles } from './share-store';

/**
 * `proof` is null when the report is not the caller's to open: a malformed id, or any reason
 * `memberProof` gives null for. It is null for a signed-out caller too (`user` null), with no report
 * read.
 */
export const openReport = cache(async (id: string) => {
  const { session, user } = await sessionUser();
  if (!user || !isId(id)) return { session, user, proof: null };
  const admin = supabaseAdmin();
  const proof = await memberProof({ session, admin, files: supabaseShareFiles(admin) }, id);
  return { session, user, proof };
});

/**
 * A `<site id>-<YYYY-MM>` address with V2_PROOF_REPORTS_V1 on (issue #647): that site's proof report of
 * that month, for a paid account. `report` is null for a Free account, a site that is not among those
 * the caller's own session reads in the account they act in, and a month outside the plan's history.
 * It is null for a signed-out caller too (`user` null), with nothing else read.
 */
export const openProofReport = cache(async (id: string) => {
  const { session, user } = await sessionUser();
  if (!user) return { user, report: null };
  const page = await readSettingsPage();
  if (page.kind !== 'account' || page.tier === 'free') return { user, report: null };
  const view = viewAt(page.d, page.viewer);
  const month = proofMonth(view, id);
  if (month === null) return { user, report: null };
  const record = proofRecord(view, month, await readProofEvidence(session, month), page.d.changes);
  return { user, report: { page, month, record } };
});
