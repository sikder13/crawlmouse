/**
 * Minting a v2 public report (CC-29 D7, Q21): `POST /api/reports/mint` with `{checkId}`, while
 * V2_CHECKS_PUBLIC is on. The route parses the body and hands the work here, with its dependencies
 * injected (`mint-deps.ts` builds them over Supabase).
 *
 * The order is the guard: a signed-in caller (401 otherwise); v1's authed cap, `mint:<user>` at
 * MINT_REPORTS_PER_DAY, with Turnstile once it is spent, as v1's mint does; then, through the
 * caller's own session and before any service-role read, the check as RLS shows it and
 * `is_member_for_site` for its site. A check of another account and a missing check are the same
 * 404. Then `seat_may(<the site's account>, 'mint_report')`, also through the session: a role that
 * may not publish the client (a developer) is 403 `role_refused` (CC-37 Q16). Only a `finished` check
 * mints, or one partial for its page cap alone (`publishable`): any other partial one is 409
 * `check_partial` (the snapshot has no place for what was not measured), any other status 409
 * `check_not_finished`.
 *
 * Then, with the service role: a host with a taken-down report is 409 `host_taken_down`, whichever
 * account or check that report was of. The report already minted for the check is answered with its slug;
 * otherwise the check is read back and its snapshot built (`buildPublicSnapshot`), and one row is
 * inserted, its `domain` the snapshot's host through `normalizeDomain`. The row sets neither `listed` nor `indexable`, so the column defaults make it unlisted
 * and noindex (`mint.db.test.ts` reads them back). A unique violation on the check
 * (`public_reports_check_uq`, a concurrent mint) answers the first report's slug; one on the slug is
 * retried with a fresh slug. A new report sends `report_minted {kind: 'v2'}`.
 */
import { normalizeDomain } from '../../domain';
import { isUndefinedColumnError } from '../../pg-errors';
import { publishable, type PublishableCheck } from './publishable';
import type { PublicSnapshotV2 } from './snapshot';

const MAX_SLUG_ATTEMPTS = 3;
const UNIQUE_VIOLATION = '23505';

export interface MintV2Request {
  checkId: string;
  turnstileToken?: string;
}

export interface WriteError {
  code?: string;
  message?: string;
}

export interface MintV2Deps {
  /** The signed-in caller, from their session; null when signed out. */
  user(): Promise<{ id: string } | null>;
  /** The check as the caller's own session reads it (RLS), or null when it shows none. */
  checkAsCaller(checkId: string): Promise<({ siteId: string } & PublishableCheck) | null>;
  /** `is_member_for_site` through the caller's own session. */
  isMemberForSite(siteId: string): Promise<boolean>;
  /** `seat_may(<the site's account>, 'mint_report')` through the caller's own session. */
  mayMint(siteId: string): Promise<boolean>;
  /** Counts one mint against `key`'s bucket: MINT_REPORTS_PER_DAY a day, as v1's mint. */
  rateLimit(key: string): Promise<{ allowed: boolean }>;
  verifyTurnstile(token: string, ip?: string): Promise<boolean>;
  /** Whether a public report of this site's host was taken down (`hostTakenDown`). Service role. */
  hostTakenDown(siteId: string): Promise<boolean>;
  /** The slug of the report already minted for this check, or null. Service role. */
  slugForCheck(checkId: string): Promise<string | null>;
  /** The finished check read back and its snapshot built, with its site's account. Service role. */
  snapshotOf(
    checkId: string,
    mintedAt: string,
  ): Promise<{ snapshot: PublicSnapshotV2; accountId: string | null }>;
  /** One `public_reports` insert. Service role. */
  insert(row: {
    slug: string;
    audit_id: null;
    check_id: string;
    site_id: string;
    account_id: string;
    domain: string;
    report_snapshot: PublicSnapshotV2;
    minted_by: string;
  }): Promise<{ error: WriteError | null }>;
  /** `report_minted`, keyed by the person who minted (`userId`), with the account. */
  reportMinted(accountId: string, userId: string): Promise<void>;
  newSlug(): string;
  now(): Date;
}

export interface MintAnswer {
  status: number;
  body: { slug: string; alreadyPublic: boolean } | { error: string };
}

const refuse = (status: number, error: string): MintAnswer => ({ status, body: { error } });
const answer = (slug: string, alreadyPublic: boolean): MintAnswer => ({
  status: 200,
  body: { slug, alreadyPublic },
});

export async function mintV2(
  deps: MintV2Deps,
  { checkId, turnstileToken }: MintV2Request,
  ip: string,
): Promise<MintAnswer> {
  const user = await deps.user();
  if (!user) return refuse(401, 'auth_required');

  const cap = await deps.rateLimit(`mint:${user.id}`);
  if (!cap.allowed) {
    if (!turnstileToken) return refuse(429, 'captcha_required');
    const ok = await deps.verifyTurnstile(turnstileToken, ip === 'unknown' ? undefined : ip);
    if (!ok) return refuse(429, 'captcha_failed');
  }

  const check = await deps.checkAsCaller(checkId);
  if (!check || !(await deps.isMemberForSite(check.siteId))) return refuse(404, 'not_found');
  if (!(await deps.mayMint(check.siteId))) return refuse(403, 'role_refused');
  if (!publishable(check)) {
    return refuse(409, check.status === 'partial' ? 'check_partial' : 'check_not_finished');
  }
  // A takedown is about the host, so a later check of it may not publish it again.
  if (await deps.hostTakenDown(check.siteId)) return refuse(409, 'host_taken_down');

  const existing = await deps.slugForCheck(checkId);
  if (existing) return answer(existing, true);

  const { snapshot, accountId } = await deps.snapshotOf(checkId, deps.now().toISOString());
  if (accountId === null) return refuse(404, 'not_found');

  for (let attempt = 0; attempt < MAX_SLUG_ATTEMPTS; attempt++) {
    const slug = deps.newSlug();
    const { error } = await deps.insert({
      slug,
      audit_id: null,
      check_id: checkId,
      site_id: check.siteId,
      account_id: accountId,
      // The key claim, visibility and the badge compare with `domain_verifications.domain`, which
      // `/api/verify/start` stores through normalizeDomain; the snapshot keeps the host it shows.
      domain: normalizeDomain(snapshot.host),
      report_snapshot: snapshot,
      minted_by: user.id,
    });
    if (!error) {
      await deps.reportMinted(accountId, user.id);
      return answer(slug, false);
    }
    if (isUndefinedColumnError(error)) return refuse(503, 'minting_unavailable');
    // Thrown, not answered: the route reports it to Sentry and answers 500 'could not mint' (an
    // unreported 500 here was invisible, note 083).
    if (error.code !== UNIQUE_VIOLATION) {
      throw new Error(`public_reports insert failed: ${error.code} ${error.message}`);
    }
    // A report for this check was minted meanwhile: answer it. Otherwise the slug collided.
    const first = await deps.slugForCheck(checkId);
    if (first) return answer(first, true);
  }
  return refuse(500, 'could not mint');
}
