// Cost-control constants — the 18%-of-MRR-ceiling levers, in one place to tune.
export const FREE_PAGE_CAP = 500;
export const PRO_PAGE_CAP = 2000;
export const FREE_CONCURRENCY = 1; // free crawls run sequentially
export const PRO_CONCURRENCY = 8; // Pro crawls run concurrently
export const FREE_FINDING_LIMIT = 5; // top-N findings per category shown to free users
export const AUDIT_TTL_DAYS = 30; // free-tier audits expire after N days

// Grading: a site is "passing" at C or above. The engine's grade boundary is
// `score >= 60 => C` (packages/engine/src/grade.ts); keep this the single source
// of truth for the UI's passing/needs-work split so it can never drift from it.
export const PASSING_SCORE = 60;
export const isPassingScore = (score: number | null | undefined): boolean =>
  score != null && score >= PASSING_SCORE;

// Rate-limit levers (abuse + cost control). These are the COARSE pre-Turnstile friction gates, not
// the real guardrails — the global ceiling (fail-closed), Turnstile, the 500-page crawl cap, and the
// TTL cleanup are the actual cost/abuse protections (all untouched). Tuned so genuine humans rarely
// hit friction: mobile carriers use CGNAT (many real users behind one IP), so the per-IP caps are
// generous; the per-domain cap allows a user to iterate on their OWN site (the freemium loop).
export const IP_AUDITS_PER_DAY_ANON = 20;
export const IP_AUDITS_PER_DAY_USER = 40; // > anon: a logged-in caller is more trusted, never stricter
export const DOMAIN_AUDITS_PER_HOUR = 5; // free/anon: lets a user re-check their own site; still caps spam
// Global backstop: a hard ceiling on total audits started per day across ALL callers. Sized well
// above expected launch volume; trips only on a platform-wide abuse spike. (18%-MRR guard.)
export const GLOBAL_AUDITS_PER_DAY = 5000;
/** The `rate_limits` bucket that counts every check start against GLOBAL_AUDITS_PER_DAY. */
export const GLOBAL_AUDITS_BUCKET = 'global:audits:day';
// Issue #641: robots.txt reads and manual looks over all sites in an hour. Apart from the ceiling above
// on purpose: hourly reads of a few hundred sites would use up the day's audits.
export const GLOBAL_LOOKS_PER_HOUR = 5000;
// Pages asked as they are added to a site's watched pages (issue #808). Over it a page is still added,
// and first read by the next look, so adding and removing in a loop cannot be used to load a site.
export const WATCHED_ADD_CHECKS_PER_SITE_PER_HOUR = 60;
// Sign-in emails per IP: a backstop, not the main protection (CTO note 189, owner-approved §5).
// Offices, agencies, co-working spaces and CGNAT put many people behind one address; 5 refused them.
export const MAGIC_LINK_PER_IP_PER_HOUR = 30;
export const MAGIC_LINK_PER_EMAIL_PER_HOUR = 3; // sign-in emails per address: the inbox-flood guard
export const VERIFY_CHECKS_PER_HOUR = 10; // domain-verification checks per user (outbound fetch/DNS)
export const MINT_REPORTS_PER_DAY = 20; // public reports minted per authed user per day
// SPEC 04 §3 — anon minting is now allowed (capability = a completed audit UUID); cap it per-IP.
// Lower than the authed cap: an anon IP can start at most IP_AUDITS_PER_DAY_ANON audits/day and each
// mint needs a completed one, and CGNAT means many humans per IP — 10 covers legit use, halves spam.
export const MINT_REPORTS_PER_IP_PER_DAY_ANON = 10;
// SPEC 04 §3/§9 — self-service hide for the minter (capability = the audit UUID). Generous (you hide
// your OWN mints) but bounded as defense-in-depth against a harvested-UUID script.
export const HIDE_REPORTS_PER_IP_PER_DAY = 30;
// CC-29 Q14 — the shared report's view beacon (POST /api/reports/[slug]/view): one post per page view,
// so a reader opening many reports stays well under it; a script counting views does not.
export const REPORT_VIEWS_PER_IP_PER_HOUR = 120;
// SPEC 04 §9 — claim a public report. The REAL gate is auth + proving domain ownership (a verified
// domain_verifications row), so this per-user hourly cap is only defense-in-depth against hammering.
export const CLAIM_ATTEMPTS_PER_HOUR = 20;
// SPEC 04 §8 — owner visibility toggle (listed/indexable) on a claimed report. Per-user, generous
// (owners tweak their own reports) but bounded.
export const VISIBILITY_UPDATES_PER_HOUR = 60;
// SPEC 04 §5 — white-label toggle (brand on/off) on a claimed Pro report. Per-user, generous (an owner
// iterating on their own brand) but bounded as defense-in-depth (the real gate is claim + Pro).
export const WHITE_LABEL_UPDATES_PER_HOUR = 30;
// SPEC 04 §5 — logo uploads on a claimed Pro report. Stricter than the text toggle (each accepted upload
// writes to storage): a paying, identified owner tuning one logo needs only a handful per hour.
export const LOGO_UPLOADS_PER_HOUR = 10;
// SPEC 04 §2 — the email-me-when-done valve. Per-IP generous-but-bounded (CGNAT; each request
// already needs a live audit capability URL, itself capped per-IP); per-email stricter so one
// address can never be flooded with "report ready" mail.
export const NOTIFY_PER_IP_PER_DAY = 10;
export const NOTIFY_PER_EMAIL_PER_DAY = 5;
export const TAKEDOWN_PER_IP_PER_DAY = 5; // takedown submissions per IP
export const TAKEDOWN_PER_DOMAIN_PER_DAY = 3; // takedown submissions per domain
export const ADMIN_TAKEDOWN_PER_IP_PER_HOUR = 30; // defense-in-depth throttle on the admin action endpoint
export const WAITLIST_PER_IP_PER_DAY = 5; // developer-waitlist signups per IP
// SPEC 04 §8 — bound on the /r/ claimed+indexable sitemap section (well under the 50k-URL sitemap
// limit; claimed reports are invested-owner pages, so real volume stays far below this). Hitting it is
// logged, never silently truncated — a paginated sitemap index is the follow-up if it ever fires.
export const SITEMAP_REPORTS_MAX = 5000;

// SSE result stream.
export const SSE_POLL_MS = 2500;
export const SSE_MAX_DURATION_S = 300; // Vercel Fluid Compute ceiling: 300s Hobby / 800s Pro
// Self-terminate the stream this long after it opens — comfortably before SSE_MAX_DURATION_S — so a
// stuck / never-completing audit isn't truncated mid-write when Vercel kills the function at the
// ceiling. The route emits a `retry:` hint and closes; the client's EventSource reconnects and
// resumes polling cleanly. 250s leaves a 50s buffer under the 300s ceiling.
export const SSE_SELF_CLOSE_MS = 250_000;
