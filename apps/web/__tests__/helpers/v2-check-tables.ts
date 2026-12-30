import { createHash, randomUUID } from 'node:crypto';
import type { PGlite, Transaction } from '@electric-sql/pglite';

/**
 * Shared by the CC-06 tests: the three migrations, an insert helper, a valid row for every table
 * migration 003 creates, and a two-account world with a scoped seat.
 *
 * The rows are the smallest that satisfy every constraint. A CHECK test starts from one of them and
 * breaks a single column, so a row here that violated anything would make those tests pass for the
 * wrong reason; `every builder's row inserts` in v2-003-check-tables.test.ts guards that.
 */

export const MIGRATION_003 = '20261102000001_v2_003_sites_checks.sql';
export const MIGRATION_005 = '20261102000002_v2_005_sharing_columns.sql';
export const MIGRATION_007 = '20261102000003_v2_007_storage.sql';
export const MIGRATION_001 = '20261101000001_v2_001_entitlement_tables.sql';
export const MIGRATION_006B = '20261103000001_v2_006b_ledger_usage.sql';

export function revertFile(migration: string): string {
  return migration.replace(/\.sql$/, '.revert.sql');
}

/** Migration files up to and including `migration`. */
export function through(migration: string): (file: string) => boolean {
  return (file) => file <= migration;
}

/** Migration files strictly before `migration`. */
export function before(migration: string): (file: string) => boolean {
  return (file) => file < migration;
}

type Db = PGlite | Transaction;
type Row = Record<string, unknown>;

const ident = (name: string) => `"${name.replace(/"/g, '""')}"`;

/**
 * Insert `row` into `public.<table>`. Values go through `jsonb_populate_record`, so a JSON array
 * lands in an array column, an object or array in a jsonb column, and JSON null as SQL NULL.
 */
export async function insertRow(db: Db, table: string, row: Row): Promise<void> {
  const cols = Object.keys(row).map(ident).join(', ');
  await db.query(
    `insert into public.${ident(table)} (${cols})
     select ${cols} from jsonb_populate_record(null::public.${ident(table)}, $1::jsonb)`,
    [JSON.stringify(row)],
  );
}

export async function signUp(db: Db, email: string): Promise<string> {
  const id = randomUUID();
  await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, email]);
  return id;
}

export async function personalAccount(
  db: Db,
  userId: string,
): Promise<{ accountId: string; seatId: string }> {
  const { rows } = await db.query<{ account_id: string; seat_id: string }>(
    `select u.default_account_id as account_id, s.id as seat_id
       from public.users u join public.seats s on s.account_id = u.default_account_id and s.user_id = u.id
      where u.id = $1`,
    [userId],
  );
  return { accountId: rows[0]!.account_id, seatId: rows[0]!.seat_id };
}

export const SHA = (n: number) => n.toString(16).padStart(64, '0');
const CRAWL_UA = 'Mozilla/5.0 (compatible; Crawlmouse/2.0; +https://crawlmouse.com/bot)';
/** sha256 hex of the UTF-8 URL: what page_results.url_hash and the link_edges hashes hold. */
export const urlHash = (url: string) => createHash('sha256').update(url, 'utf8').digest('hex');
const T0 = '2026-10-20T06:00:00.000Z';
/** The partition month of a check queued at T0. */
export const MONTH0 = '2026-10-01';
/** The lineage prepareMeasurement() inserts, which the row builders name by default. */
export const LINEAGE = '1e000000-0000-4000-8000-0000000000aa';
const T1 = '2026-10-20T06:05:00.000Z';
const T2 = '2026-10-20T06:20:00.000Z';

/** A valid row for every public table migrations 003, 006b, 008 and 027b create. Measurement rows need prepareMeasurement(). */
export const ROWS = {
  measurement_lineages: (id: string, n: number): Row => ({
    id,
    engine_sha: n.toString(16).padStart(40, '0'),
    detector_ruleset_version: '1.0.0',
    crawler_registry_version: SHA(n),
    worker_release: `registry.fly.io/crawlmouse-worker:test-${n}`,
    population_version: null,
  }),
  sites: (id: string, accountId: string | null, host: string): Row => ({
    id,
    account_id: accountId,
    host,
    staging_of_site_id: null,
    client_name: null,
    client_contact_name: null,
    client_contact_email: null,
    schedule_cadence: accountId === null ? null : 'weekly',
    schedule_iso_weekday: accountId === null ? null : 1,
    schedule_hour_local: accountId === null ? null : 6,
    paused_reason: null,
    competitor_hosts: [],
    slack_channel: null,
    owner_seat_id: null,
    created_at: T0,
  }),
  checks: (id: string, siteId: string): Row => ({
    id,
    site_id: siteId,
    previous_check_id: null,
    status: 'finished',
    trigger: 'manual',
    grade_version: '2.0.0',
    queued_at: T0,
    started_at: T1,
    finished_at: T2,
    tested_at: T1,
    expires_at: null,
    deferred_until: null,
    failure_reason: null,
    result_email: null,
    coverage: { pages_discovered: 1, pages_crawled: 1 },
    technical_seo: { score: 80, refusal: { refused: false } },
    ai_readability: { withheld: false },
    structure: null,
    without_js: null,
    content: null,
    signals: [],
    crawlers: [],
    stack: null,
    competitors: [],
    progress: null,
    lineage_id: LINEAGE,
  }),
  page_results: (checkId: string, url: string): Row => ({
    check_id: checkId,
    check_month: MONTH0,
    lineage_id: LINEAGE,
    url,
    template_key: '/',
    kind: 'content',
    status_code: 200,
    depth: 0,
    links_in: 0,
    links_out: 1,
    pagerank_share: 0.5,
    is_orphan: false,
    js_only: false,
    found_via: 'link',
    sitemap_lastmod: null,
    suggested_parent_url: null,
    sampled: true,
    without_js: null,
    crawlers_reached: null,
    crawlers_reading_text: null,
    content_failures: [],
    final_url: url,
    redirect: null,
    canonical_declared: null,
    hreflang: null,
    content_simhash: null,
    is_html: true,
    links_read: true,
    robots_search: [],
    identity_sent: CRAWL_UA,
    source_ip_class: 'fly_egress',
    request_headers: [{ name: 'User-Agent', value: CRAWL_UA }],
    headers: [{ name: 'server', value: 'cloudflare' }],
  }),
  link_edges: (checkId: string, from: string, to: string): Row => ({
    check_id: checkId,
    check_month: MONTH0,
    lineage_id: LINEAGE,
    from_url: from,
    to_url: to,
    anchor_text: 'Shop tents',
    is_generic_anchor: false,
    js_only: false,
  }),
  access_tests: (id: string, checkId: string): Row => ({
    id,
    check_id: checkId,
    check_month: MONTH0,
    lineage_id: LINEAGE,
    ua: 'GPTBot',
    page_url: 'https://example.com/',
    template_key: '/',
    tested_at: T1,
    verdict: 'allowed',
    evidence_class: 'simulated',
    identity_sent: 'Mozilla/5.0 (compatible; GPTBot/1.2)',
    source_ip_class: 'fly_egress',
    limitations: [],
    cause: null,
    request_headers: [],
    raw_status: 200,
    final_url: null,
    headers: [],
    byte_count: 1000,
    word_count: 120,
    body_excerpt: '<html>',
    // 006d's NOT NULL columns; seedWorld leaves them out on a database migrated before 006d.
    identity_role: 'crawler',
    tagged: true,
  }),
  site_fixes: (id: string, siteId: string, checkId: string, n: number): Row => ({
    id,
    site_id: siteId,
    fingerprint: n.toString(16).padStart(16, '0'),
    number: n,
    type: 'orphan_pages',
    section: 'structure',
    title: 'Link to the orphan pages',
    detail: null,
    recommendation_class: 'best_practice',
    status: 'open',
    last_state: 'detected',
    last_measured_check_id: checkId,
    first_seen_check_id: checkId,
    confidence: 'confirmed',
    affected_pages: 3,
    template_key: null,
    crawler_uas: [],
    rank: 1,
    effect: { technical_seo: 2, ai_readability: 1, ai_readability_pending_on: [], estimate: true },
    effort: null,
    before_after: [],
    packet: null,
  }),
  fix_events: (id: string, fixId: string, checkId: string): Row => ({
    id,
    fix_id: fixId,
    at: T2,
    kind: 'verified',
    by_seat_id: null,
    check_id: checkId,
  }),
  changes: (id: string, siteId: string, checkId: string): Row => ({
    id,
    site_id: siteId,
    check_id: checkId,
    previous_check_id: null,
    detected_at: T2,
    kind: 'opened',
    severity: 'bad',
    subject: 'crawler_access',
    summary: 'GPTBot is now blocked',
    where: 'robots.txt',
    pages_affected: 1,
    ua: 'GPTBot',
    grade_deltas: [],
    cause: null,
    fix_id: null,
    notified: null,
  }),
  evidence_blobs: (id: string, checkId: string): Row => ({
    id,
    check_id: checkId,
    storage_path: `anon/x/${checkId}.v1.json.gz`,
    version: 1,
    bytes: 2048,
    sha256: SHA(1),
    contents: { pages: 1 },
  }),
  alert_rules: (
    id: string,
    accountId: string,
    siteId: string | null,
    kind = 'crawler_blocked',
  ): Row => ({
    id,
    account_id: accountId,
    site_id: siteId,
    kind,
    enabled: true,
    threshold_points: kind === 'text_drop' ? 10 : null,
    channels: ['email'],
    last_fired_at: null,
    last_fired_check_id: null,
  }),
  alert_events: (id: string, ruleId: string, siteId: string, checkId: string): Row => ({
    id,
    rule_id: ruleId,
    site_id: siteId,
    check_id: checkId,
    change_ids: [],
    channel: 'email',
    destination_hash: SHA(2),
    provider_message_id: null,
    status: 'sent',
    sent_at: T2,
  }),
  reports: (id: string, accountId: string, siteId: string, checkId: string): Row => ({
    id,
    account_id: accountId,
    site_id: siteId,
    kind: 'audit_pdf',
    format: 'pdf',
    status: 'ready',
    made_by: 'user',
    created_at: T2,
    covers_check_ids: [checkId],
    byte_count: 4096,
    share_expires_at: null,
    public_slug: null,
    scheduled_for: null,
    sent_at: null,
    recipient_email: null,
    owner_seat_id: null,
    headline: null,
    open_tracking: false,
    opened_at: null,
    storage_path: null,
  }),
  report_schedules: (siteId: string, accountId: string): Row => ({
    site_id: siteId,
    account_id: accountId,
    cadence: 'weekly',
    iso_weekday: 1,
    time_local: '08:00',
    timezone: 'America/Denver',
    send_when_unchanged: false,
    open_tracking: false,
    page_slug: 'client-a',
    paused_by_recipient_at: null,
  }),
  share_links: (tokenHash: string, reportId: string): Row => ({
    token_hash: tokenHash,
    report_id: reportId,
    expires_at: '2026-11-20T06:00:00.000Z',
    created_by: null,
    view_count: 0,
  }),
  api_keys: (id: string, accountId: string, keyHash: string): Row => ({
    id,
    account_id: accountId,
    name: 'CI',
    prefix: 'cm_ro_ab12cd',
    key_hash: keyHash,
    scopes: ['read:checks'],
    created_by: null,
  }),
  deploy_hooks: (id: string, siteId: string, tokenHash: string): Row => ({
    id,
    site_id: siteId,
    token_hash: tokenHash,
    provider: 'vercel',
    fire_count: 0,
  }),
  seat_sites: (seatId: string, siteId: string, accountId: string): Row => ({
    seat_id: seatId,
    site_id: siteId,
    account_id: accountId,
  }),
  check_ledger_links: (checkId: string, runId: string): Row => ({
    check_id: checkId,
    run_id: runId,
    observed_month: MONTH0,
  }),
  usage_events: (id: string, accountId: string, checkId: string | null): Row => ({
    id,
    account_id: accountId,
    kind: 'check_finished',
    check_id: checkId,
    report_id: null,
    api_key_id: null,
    result: 'delivered',
    billable: true,
    compute_seconds: 12.5,
    request_count: 40,
    occurred_at: T2,
    idempotency_key: `check:${id}`,
  }),
  // 027b's tables (account settings, deletion, the Slack destination). No client role reads any of
  // them; a link row is seeded revoked, and the queue rows name a window long past, so no flow
  // under test treats the world's owner as mid-deletion or mid-change by their presence alone.
  account_tokens: (id: string, accountId: string, userId: string): Row => ({
    id,
    account_id: accountId,
    user_id: userId,
    kind: 'delete_confirm',
    recipient: 'owner@example.com',
    expires_at: '2099-01-01T00:00:00.000Z',
    revoked_at: T1,
  }),
  account_events: (id: string, accountId: string, userId: string): Row => ({
    id,
    account_id: accountId,
    kind: 'delete_requested',
    actor_user_id: userId,
    at: T1,
  }),
  pending_erasures: (userId: string, accountId: string): Row => ({
    user_id: userId,
    accounts: [accountId],
    confirmed_at: T1,
    purge_after: T2,
  }),
  deletion_cancellations: (subscriptionId: string, userId: string, accountId: string): Row => ({
    subscription_id: subscriptionId,
    user_id: userId,
    account_id: accountId,
    we_set_cancel: true,
  }),
  // 029: the Agency Plus contact form's row. It names no account; the world seeds one per account so
  // the cross-account test shows no client reads either.
  contact_requests: (email: string): Row => ({ email, sites: 100, note: null }),
  // 033: an operator and a line of the console's record. Neither references an account or a user;
  // the world seeds one of each per account so the cross-account test shows no client reads either.
  operators: (userId: string): Row => ({ user_id: userId }),
  operator_actions: (operatorId: string, accountId: string): Row => ({
    operator_id: operatorId,
    action: 'view_account',
    account_id: accountId,
    target: accountId,
  }),
  // CC-33: a founder notice. It names an account and holds no foreign key; service only.
  founder_notices: (key: string, accountId: string): Row => ({
    event_key: key,
    kind: 'signup',
    account_id: accountId,
    occurred_at: T1,
    state: 'send',
  }),
  // CC-38: the record of an account qa:seed made. It names an account and holds no foreign key;
  // service only.
  qa_accounts: (accountId: string): Row => ({ account_id: accountId, qa_key: 'free' }),
  // CC-41: an account's first touch, written once at its first login; service only.
  account_attribution: (accountId: string): Row => ({
    account_id: accountId,
    utm_source: 'linkedin',
    utm_medium: 'social',
    landing_path: '/blog/x',
    first_seen_at: T0,
  }),
  // V2R A2: a day's committed browser time, and one render phase's reservation; service only. They
  // name no account: the budget is the whole product's.
  render_budget_days: (day: string): Row => ({ day, committed_ms: 100 }),
  render_reservations: (id: string, checkId: string, day: string): Row => ({
    id,
    check_id: checkId,
    day,
    reserved_ms: 100,
  }),
  // V2R row 17: a full render an account took this month, one row per check; service only.
  full_render_uses: (accountId: string, checkId: string, month: string): Row => ({
    account_id: accountId,
    month,
    check_id: checkId,
  }),
  // CC-41: a check's ledger draft, held until the writer records it; service only.
  check_ledger_drafts: (checkId: string): Row => ({
    check_id: checkId,
    draft: {
      cms: null,
      frontend_framework: null,
      edge_vendor: null,
      without_js_state: null,
      share_2xx: 1,
      share_3xx: 0,
      share_4xx: 0,
      share_5xx: 0,
      share_unanswered: 0,
      signals_detected: [],
      signals_indeterminate: [],
      observations: [],
    },
  }),
  account_slack_destinations: (accountId: string, secretId: string): Row => ({
    account_id: accountId,
    vault_secret_id: secretId,
    last4: 'abcd',
  }),
  crawl_batches: (checkId: string, batch: number): Row => ({
    check_id: checkId,
    batch,
    kind: 'crawl',
    nonce: `fixture-nonce-${String(batch).padStart(4, '0')}`,
    status: 'posted',
    posted_at: T1,
    finished_at: null,
    summary: null,
    result_path: null,
  }),
  persist_chunks: (checkId: string, chunk: number): Row => ({
    check_id: checkId,
    collection: 'link_edges',
    chunk,
    rows: [],
  }),
  // The staged save (20261224123154): a slice of one oversized row, `{}` in base64, and the state a
  // save keeps between its calls. Service only.
  persist_row_slices: (checkId: string, chunk: number): Row => ({
    check_id: checkId,
    collection: 'fixes',
    row_index: 0,
    chunk,
    parts: ['e30='],
    byte_length: 2,
  }),
  persist_state: (checkId: string): Row => ({
    check_id: checkId,
    grading_lineage_id: LINEAGE,
    fetching_lineage_id: LINEAGE,
  }),
  fix_email_requests: (id: string, fixId: string, accountId: string, seatId: string): Row => ({
    id,
    fix_id: fixId,
    account_id: accountId,
    requested_by_seat_id: seatId,
    to_email: 'dev@agency.example',
    requested_at: T1,
    sent_at: null,
  }),
  email_sends: (id: string, accountId: string | null): Row => ({
    id,
    idempotency_key: `mail:${id}`,
    kind: 'alert',
    address_hash: SHA(3),
    account_id: accountId,
    status: 'sending',
    attempts: 1,
    claimed_at: T1,
    updated_at: T1,
  }),
  email_suppressions: (hash: string): Row => ({
    address_hash: hash,
    reason: 'hard_bounce',
    first_at: T1,
    last_at: T1,
  }),
  slack_sends: (id: string, accountId: string | null): Row => ({
    id,
    idempotency_key: `slack:${id}`,
    account_id: accountId,
    status: 'sending',
    attempts: 1,
    claimed_at: T1,
    updated_at: T1,
  }),
  // The sprint database set. Seeded directly by seedWorld; these builders only name the tables.
  fix_originals: (): Row => ({}),
  fix_rechecks: (): Row => ({}),
  incidents: (): Row => ({}),
  looks: (): Row => ({}),
  watched_pages: (): Row => ({}),
  incident_deliveries: (): Row => ({}),
  webhook_destinations: (): Row => ({}),
  client_alert_routes: (): Row => ({}),
} as const;

/** A valid research.check_runs row (the ledger is not in `public`, so not in ROWS). */
export const ledgerRun = (id: string, siteKey: string, lineageId = LINEAGE): Row => ({
  id,
  observed_month: MONTH0,
  site_key: siteKey,
  site_key_version: 1,
  lineage_id: lineageId,
  supersedes_id: null,
  supersedes_month: null,
  cms: 'shopify',
  frontend_framework: 'shopify_liquid',
  edge_vendor: 'cloudflare',
  without_js_state: 'readable',
  share_2xx: 0.9,
  share_3xx: 0.05,
  share_4xx: 0.05,
  share_5xx: 0,
  share_unanswered: 0,
  signals_detected: ['schema_org'],
  signals_indeterminate: [],
});

/** A valid research.crawler_observations row. */
export const ledgerObservation = (runId: string, crawler = 'GPTBot'): Row => ({
  run_id: runId,
  observed_month: MONTH0,
  crawler,
  verdict: 'blocked_by_ua_rule',
  cause: 'cloudflare_1020',
  robots_rule: 'wildcard_allow_all',
});

/** Insert `row` into `research.<table>`, as insertRow does for public. */
export async function insertLedgerRow(db: Db, table: string, row: Row): Promise<void> {
  const cols = Object.keys(row).map(ident).join(', ');
  await db.query(
    `insert into research.${ident(table)} (${cols})
     select ${cols} from jsonb_populate_record(null::research.${ident(table)}, $1::jsonb)`,
    [JSON.stringify(row)],
  );
}

/**
 * What a test database needs before it holds measurement rows: the partitions of the months the
 * fixtures and builders use (October to December 2026; the migrations create only the months around
 * the day they run), and the lineage the builders name.
 */
export async function prepareMeasurement(db: Db): Promise<void> {
  await premakeTestMonths(db);
  await insertRow(db, 'measurement_lineages', ROWS.measurement_lineages(LINEAGE, 0xaa));
}

/** The partitions of October to December 2026. Creates only the missing ones, so it can run again. */
export async function premakeTestMonths(db: Db): Promise<void> {
  await db.query(`select public.v2_premake_month_partitions(date '2026-10-01', date '2026-12-01')`);
}

export type NewTable = keyof typeof ROWS;
/** The public tables 006b creates. */
export const TABLES_006B: readonly NewTable[] = ['check_ledger_links', 'usage_events'];
/** The public tables 008 creates. */
export const TABLES_008: readonly NewTable[] = ['crawl_batches', 'persist_chunks'];
/** The public tables 026b creates. */
export const TABLES_026B: readonly NewTable[] = ['fix_email_requests'];
/** The public tables 027b creates. */
export const TABLES_027B: readonly NewTable[] = [
  'account_tokens',
  'account_events',
  'pending_erasures',
  'deletion_cancellations',
  'account_slack_destinations',
];
/** The public tables 028 creates. */
export const TABLES_028: readonly NewTable[] = ['email_sends', 'email_suppressions', 'slack_sends'];
/** The public tables 029 creates. */
export const TABLES_029: readonly NewTable[] = ['contact_requests'];
/** The public tables 033 creates. */
export const TABLES_033: readonly NewTable[] = ['operators', 'operator_actions', 'founder_notices'];
/** The public tables CC-38's migration creates. */
export const TABLES_038: readonly NewTable[] = ['qa_accounts'];
/** The public tables CC-41's migration creates. */
export const TABLES_041: readonly NewTable[] = ['account_attribution', 'check_ledger_drafts'];
/** The public tables V2R A2's render budget migration creates. */
export const TABLES_RENDER_BUDGET: readonly NewTable[] = [
  'render_budget_days',
  'render_reservations',
];
/** The public table row 17's full-render migration creates. */
export const TABLES_FULL_RENDER: readonly NewTable[] = ['full_render_uses'];
/** The public tables the staged-persist migration (20261224123154) creates. */
export const TABLES_STAGED_PERSIST: readonly NewTable[] = ['persist_row_slices', 'persist_state'];
/** The public tables Ticket 1, Ticket 0b and the sprint changes create. */
export const TABLES_SPRINT: readonly NewTable[] = [
  'fix_originals',
  'fix_rechecks',
  'incidents',
  'looks',
  'watched_pages',
  'incident_deliveries',
  'webhook_destinations',
  'client_alert_routes',
];
/** The tables 003 creates. */
export const NEW_TABLES = (Object.keys(ROWS) as NewTable[])
  .filter(
    (t) =>
      !TABLES_006B.includes(t) &&
      !TABLES_008.includes(t) &&
      !TABLES_026B.includes(t) &&
      !TABLES_027B.includes(t) &&
      !TABLES_028.includes(t) &&
      !TABLES_029.includes(t) &&
      !TABLES_033.includes(t) &&
      !TABLES_038.includes(t) &&
      !TABLES_041.includes(t) &&
      !TABLES_RENDER_BUDGET.includes(t) &&
      !TABLES_FULL_RENDER.includes(t) &&
      !TABLES_STAGED_PERSIST.includes(t) &&
      !TABLES_SPRINT.includes(t),
  )
  .sort();
/** Every public table 003, 006b, 008, 026b, 027b, 028, 029, 033, CC-38's and CC-41's migrations create. */
export const ALL_NEW_TABLES = (Object.keys(ROWS) as NewTable[]).sort();

/** Where a seeded row belongs: one of the account's two sites, or the account as a whole. */
export type Scope = 'site1' | 'site2' | 'account';

export interface World {
  accountId: string;
  ownerId: string;
  ownerSeatId: string;
  /** A developer seat on this account, scoped to site1 only. */
  scopedUserId: string;
  scopedSeatId: string;
  site1: string;
  site2: string;
  /** Every seeded row, by table: its primary key (as a JSON object) and its scope. */
  seeded: Record<NewTable, { pk: Row; scope: Scope }[]>;
}

let worldSerial = 0;

/**
 * One account with two sites and one row in every new table per site (and one account-level row
 * where a table has them), plus a developer seat scoped to site1 and an invited one scoped to site2.
 * Written as postgres, which
 * bypasses RLS here as service_role does on Supabase.
 */
export async function seedWorld(db: Db, tag: string): Promise<World> {
  const n = ++worldSerial;
  await premakeTestMonths(db);
  // A database migrated only through 003 (its revert tests) has no 006b tables to seed.
  const { rows: found } = await db.query<{ t: string | null }>(
    `select to_regclass('public.usage_events')::text as t`,
  );
  const with006b = found[0]!.t !== null;
  // Nor, migrated before 008, crawl_batches.
  const { rows: batches } = await db.query<{ t: string | null }>(
    `select to_regclass('public.crawl_batches')::text as t`,
  );
  const with008 = batches[0]!.t !== null;
  // Nor, migrated before 026b, fix_email_requests.
  const { rows: requests } = await db.query<{ t: string | null }>(
    `select to_regclass('public.fix_email_requests')::text as t`,
  );
  const with026b = requests[0]!.t !== null;
  // Nor, migrated before 027b, the account tables.
  const { rows: tokens } = await db.query<{ t: string | null }>(
    `select to_regclass('public.account_tokens')::text as t`,
  );
  const with027b = tokens[0]!.t !== null;
  // Nor, migrated before 028, the mail and Slack ledgers.
  const { rows: ledgers } = await db.query<{ t: string | null }>(
    `select to_regclass('public.email_sends')::text as t`,
  );
  const with028 = ledgers[0]!.t !== null;
  // Nor, migrated before 029, contact_requests.
  const { rows: contacts } = await db.query<{ t: string | null }>(
    `select to_regclass('public.contact_requests')::text as t`,
  );
  const with029 = contacts[0]!.t !== null;
  // Nor, migrated before 033, operators.
  const { rows: operators } = await db.query<{ t: string | null }>(
    `select to_regclass('public.operators')::text as t`,
  );
  const with033 = operators[0]!.t !== null;
  // Nor, migrated before CC-38's migration, qa_accounts.
  const { rows: qa } = await db.query<{ t: string | null }>(
    `select to_regclass('public.qa_accounts')::text as t`,
  );
  const with038 = qa[0]!.t !== null;
  // Nor, migrated before CC-41's migration, account_attribution.
  const { rows: ft } = await db.query<{ t: string | null }>(
    `select to_regclass('public.account_attribution')::text as t`,
  );
  const with041 = ft[0]!.t !== null;
  const { rows: rb } = await db.query<{ t: string | null }>(
    `select to_regclass('public.render_reservations')::text as t`,
  );
  const withRenderBudget = rb[0]!.t !== null;
  // Nor, migrated before row 17's full-render migration, full_render_uses.
  const { rows: fr } = await db.query<{ t: string | null }>(
    `select to_regclass('public.full_render_uses')::text as t`,
  );
  const withFullRender = fr[0]!.t !== null;
  // Nor, migrated before the staged-persist migration, persist_state.
  const { rows: ps } = await db.query<{ t: string | null }>(
    `select to_regclass('public.persist_state')::text as t`,
  );
  const withStagedPersist = ps[0]!.t !== null;
  // Nor, migrated before the sprint database set, its new tables.
  const { rows: sp } = await db.query<{ t: string | null }>(
    `select to_regclass('public.looks')::text as t`,
  );
  const withSprint = sp[0]!.t !== null;
  // A database migrated before 006d (the revert tests of 003 to 006c) has no identity columns.
  const { rows: identity } = await db.query<{ n: number }>(
    `select count(*)::int as n from pg_attribute
      where attrelid = 'public.access_tests'::regclass and attname in ('identity_role', 'tagged')
        and not attisdropped`,
  );
  const with006d = identity[0]!.n === 2;
  const ownerId = await signUp(db, `owner-${tag}-${n}@example.com`);
  const { accountId, seatId: ownerSeatId } = await personalAccount(db, ownerId);
  const scopedUserId = await signUp(db, `dev-${tag}-${n}@example.com`);
  const scopedSeatId = randomUUID();
  await db.query(
    `insert into public.seats (id, account_id, user_id, invited_email, role, status, accepted_at, client_scope_all)
     values ($1, $2, $3, $4, 'developer', 'active', now(), false)`,
    [scopedSeatId, accountId, scopedUserId, `dev-${tag}-${n}@example.com`],
  );

  const seeded = Object.fromEntries(
    ALL_NEW_TABLES.map((t) => [t, []]),
  ) as unknown as World['seeded'];
  const put = async (table: NewTable, row: Row, pk: Row, scope: Scope) => {
    await insertRow(db, table, row);
    seeded[table].push({ pk, scope });
  };

  const site1 = randomUUID();
  const site2 = randomUUID();
  let k = n * 100;
  // Readable by every signed-in user (measurement_lineages_read), so seeded as an account row.
  const lineage = randomUUID();
  await put(
    'measurement_lineages',
    ROWS.measurement_lineages(lineage, 0x1000 + n),
    { id: lineage },
    'account',
  );
  for (const [siteId, scope, host] of [
    [site1, 'site1', `one-${tag}-${n}.example`],
    [site2, 'site2', `two-${tag}-${n}.example`],
  ] as const) {
    await put('sites', ROWS.sites(siteId, accountId, host), { id: siteId }, scope);
    const checkId = randomUUID();
    await put(
      'checks',
      { ...ROWS.checks(checkId, siteId), lineage_id: lineage },
      { id: checkId },
      scope,
    );
    const url = `https://${host}/`;
    const month = { check_month: MONTH0 };
    await insertRow(db, 'page_results', {
      ...ROWS.page_results(checkId, url),
      lineage_id: lineage,
    });
    seeded.page_results.push({
      pk: { check_id: checkId, url_hash: urlHash(url), ...month },
      scope,
    });
    await insertRow(db, 'link_edges', {
      ...ROWS.link_edges(checkId, url, `${url}tents`),
      lineage_id: lineage,
    });
    seeded.link_edges.push({
      pk: { check_id: checkId, from_hash: urlHash(url), to_hash: urlHash(`${url}tents`), ...month },
      scope,
    });
    const at = randomUUID();
    const access: Row = { ...ROWS.access_tests(at, checkId), lineage_id: lineage };
    if (!with006d) {
      delete access.identity_role;
      delete access.tagged;
    }
    await put('access_tests', access, { id: at, ...month }, scope);
    if (with006b) {
      const run = randomUUID();
      await insertLedgerRow(db, 'check_runs', ledgerRun(run, SHA(++k), lineage));
      await put(
        'check_ledger_links',
        ROWS.check_ledger_links(checkId, run),
        { check_id: checkId, run_id: run },
        scope,
      );
      const usage = randomUUID();
      await put('usage_events', ROWS.usage_events(usage, accountId, checkId), { id: usage }, scope);
      if (with041) {
        await put(
          'check_ledger_drafts',
          ROWS.check_ledger_drafts(checkId),
          { check_id: checkId },
          scope,
        );
      }
    }
    if (with008) {
      await put(
        'crawl_batches',
        ROWS.crawl_batches(checkId, 0),
        { check_id: checkId, batch: 0 },
        scope,
      );
      await put(
        'persist_chunks',
        ROWS.persist_chunks(checkId, 0),
        { check_id: checkId, collection: 'link_edges', chunk: 0 },
        scope,
      );
    }
    if (withStagedPersist) {
      await put(
        'persist_row_slices',
        ROWS.persist_row_slices(checkId, 0),
        { check_id: checkId, collection: 'fixes', row_index: 0, chunk: 0 },
        scope,
      );
      await put(
        'persist_state',
        {
          ...ROWS.persist_state(checkId),
          grading_lineage_id: lineage,
          fetching_lineage_id: lineage,
        },
        { check_id: checkId },
        scope,
      );
    }
    const fixId = randomUUID();
    await put('site_fixes', ROWS.site_fixes(fixId, siteId, checkId, ++k), { id: fixId }, scope);
    if (withSprint) {
      // Ticket 1: the fix's frozen originals, and one re-check of them by this site's check.
      const fixRow = ROWS.site_fixes(fixId, siteId, checkId, k);
      await put(
        'fix_originals',
        {
          fix_id: fixId,
          generation: 1,
          fingerprint: fixRow.fingerprint,
          rule_id: fixRow.type,
          rule_version: 1,
          urls: ['https://seed.example/original'],
          baseline_check_id: checkId,
          baseline_kind: 'first_seen',
        },
        { fix_id: fixId, generation: 1 },
        scope,
      );
      const recheck = randomUUID();
      await put(
        'fix_rechecks',
        {
          id: recheck,
          fix_id: fixId,
          generation: 1,
          check_id: checkId,
          last_confirmed_check_id: checkId,
          confirmed_count: 1,
          failed_urls: ['https://seed.example/original'],
          rule_version: 1,
        },
        { id: recheck },
        scope,
      );
      // Ticket 0b and sprint Changes 1 and 3: an incident, a look and a watched page of the site.
      const incident = randomUUID();
      await put(
        'incidents',
        {
          id: incident,
          site_id: siteId,
          opened_at: T1,
          level: 'worth_knowing',
          cause_key: 'seed-' + scope,
        },
        { id: incident },
        scope,
      );
      const look = randomUUID();
      await put(
        'looks',
        {
          id: look,
          site_id: siteId,
          kind: 'daily_look',
          day: '2026-10-20',
          started_at: T1,
          outcome: 'unchanged',
        },
        { id: look },
        scope,
      );
      const watched = randomUUID();
      await put(
        'watched_pages',
        {
          id: watched,
          site_id: siteId,
          account_id: accountId,
          url: 'https://seed.example/watched',
          path: '/watched',
        },
        { id: watched },
        scope,
      );
      const delivery = randomUUID();
      await put(
        'incident_deliveries',
        {
          id: delivery,
          incident_id: incident,
          site_id: siteId,
          account_id: accountId,
          idempotency_key: 'seed-' + delivery,
          message_kind: 'opened',
          level: 'worth_knowing',
          channel: 'email',
          destination_hash: SHA(++k),
          status: 'pending',
        },
        { id: delivery },
        scope,
      );
      // Sprint Changes 4 and 5: a per-site webhook and a per-site client route. Their entitlement
      // triggers want a paid or Agency account, which this seeded account is not, so the seed
      // writes these rows as the table owner with user triggers off, then turns them back on.
      const webhook = randomUUID();
      await db.exec(
        'alter table public.webhook_destinations disable trigger webhook_destinations_entitlement_check',
      );
      try {
        await put(
          'webhook_destinations',
          {
            id: webhook,
            account_id: accountId,
            site_id: siteId,
            label: 'Seed webhook',
            url_vault_secret_id: randomUUID(),
            signing_vault_secret_id: randomUUID(),
            url_host: 'hooks.example',
            url_last4: 'abcd',
          },
          { id: webhook },
          scope,
        );
      } finally {
        await db.exec(
          'alter table public.webhook_destinations enable trigger webhook_destinations_entitlement_check',
        );
      }
      const route = randomUUID();
      await db.exec(
        'alter table public.client_alert_routes disable trigger client_alert_routes_agency_check',
      );
      try {
        await put(
          'client_alert_routes',
          { id: route, account_id: accountId, site_id: siteId },
          { id: route },
          scope,
        );
      } finally {
        await db.exec(
          'alter table public.client_alert_routes enable trigger client_alert_routes_agency_check',
        );
      }
    }
    if (with026b) {
      const req = randomUUID();
      await put(
        'fix_email_requests',
        ROWS.fix_email_requests(req, fixId, accountId, ownerSeatId),
        { id: req },
        scope,
      );
    }
    const ev = randomUUID();
    await put('fix_events', ROWS.fix_events(ev, fixId, checkId), { id: ev }, scope);
    const ch = randomUUID();
    await put('changes', ROWS.changes(ch, siteId, checkId), { id: ch }, scope);
    const blob = randomUUID();
    await put('evidence_blobs', ROWS.evidence_blobs(blob, checkId), { id: blob }, scope);
    const rule = randomUUID();
    await put('alert_rules', ROWS.alert_rules(rule, accountId, siteId), { id: rule }, scope);
    const ae = randomUUID();
    await put('alert_events', ROWS.alert_events(ae, rule, siteId, checkId), { id: ae }, scope);
    const rep = randomUUID();
    await put('reports', ROWS.reports(rep, accountId, siteId, checkId), { id: rep }, scope);
    await put(
      'report_schedules',
      ROWS.report_schedules(siteId, accountId),
      { site_id: siteId },
      scope,
    );
    const token = SHA(++k);
    await put('share_links', ROWS.share_links(token, rep), { token_hash: token }, scope);
    const hook = randomUUID();
    await put('deploy_hooks', ROWS.deploy_hooks(hook, siteId, SHA(++k)), { id: hook }, scope);
  }
  const accountRule = randomUUID();
  await put(
    'alert_rules',
    ROWS.alert_rules(accountRule, accountId, null),
    { id: accountRule },
    'account',
  );
  const key = randomUUID();
  await put('api_keys', ROWS.api_keys(key, accountId, SHA(++k)), { id: key }, 'account');
  if (with027b) {
    const token = randomUUID();
    await put(
      'account_tokens',
      ROWS.account_tokens(token, accountId, ownerId),
      { id: token },
      'account',
    );
    const event = randomUUID();
    await put(
      'account_events',
      ROWS.account_events(event, accountId, ownerId),
      { id: event },
      'account',
    );
    await put(
      'pending_erasures',
      ROWS.pending_erasures(ownerId, accountId),
      { user_id: ownerId },
      'account',
    );
    const sub = `sub_${tag}${n}`;
    await put(
      'deletion_cancellations',
      ROWS.deletion_cancellations(sub, ownerId, accountId),
      { subscription_id: sub },
      'account',
    );
    await put(
      'account_slack_destinations',
      ROWS.account_slack_destinations(accountId, randomUUID()),
      { account_id: accountId },
      'account',
    );
  }
  if (with028) {
    const mail = randomUUID();
    await put('email_sends', ROWS.email_sends(mail, accountId), { id: mail }, 'account');
    const hash = SHA(++k);
    await put(
      'email_suppressions',
      ROWS.email_suppressions(hash),
      { address_hash: hash },
      'account',
    );
    const slack = randomUUID();
    await put('slack_sends', ROWS.slack_sends(slack, accountId), { id: slack }, 'account');
  }
  if (with029) {
    const id = randomUUID();
    await put(
      'contact_requests',
      { id, ...ROWS.contact_requests(`${tag}${n}@example.com`) },
      { id },
      'account',
    );
  }
  if (with033) {
    const operatorId = randomUUID();
    await put('operators', ROWS.operators(operatorId), { user_id: operatorId }, 'account');
    // The identity column takes no value from the insert, so the key is the one it returns.
    const { rows: action } = await db.query<{ id: number }>(
      `insert into public.operator_actions (operator_id, action, account_id, target)
       values ($1, $2, $3, $4) returning id`,
      Object.values(ROWS.operator_actions(operatorId, accountId)),
    );
    seeded.operator_actions.push({ pk: { id: action[0]!.id }, scope: 'account' });
  }
  if (with033) {
    const key = `signup:${tag}-${n}`;
    await put(
      'founder_notices',
      ROWS.founder_notices(key, accountId),
      { event_key: key },
      'account',
    );
  }
  if (with038) {
    await put('qa_accounts', ROWS.qa_accounts(accountId), { account_id: accountId }, 'account');
  }
  if (with041) {
    await put(
      'account_attribution',
      ROWS.account_attribution(accountId),
      { account_id: accountId },
      'account',
    );
  }
  if (withRenderBudget) {
    // A day of its own per world, since the day is the key.
    const day = new Date(Date.UTC(2020, 0, n)).toISOString().slice(0, 10);
    await put('render_budget_days', ROWS.render_budget_days(day), { day }, 'account');
    const id = randomUUID();
    await put(
      'render_reservations',
      ROWS.render_reservations(id, randomUUID(), day),
      { id },
      'account',
    );
  }
  if (withFullRender) {
    const usedBy = randomUUID();
    await put(
      'full_render_uses',
      ROWS.full_render_uses(accountId, usedBy, '2026-11-01'),
      { account_id: accountId, month: '2026-11-01', check_id: usedBy },
      'account',
    );
  }
  await put(
    'seat_sites',
    ROWS.seat_sites(scopedSeatId, site1, accountId),
    { seat_id: scopedSeatId, site_id: site1 },
    'site1',
  );
  // A second scoped seat, invited and not yet accepted, covers site2: site2's scope row.
  const invitedSeatId = randomUUID();
  await db.query(
    `insert into public.seats (id, account_id, invited_email, role, status, client_scope_all)
     values ($1, $2, $3, 'developer', 'invited', false)`,
    [invitedSeatId, accountId, `invited-${tag}-${n}@example.com`],
  );
  await put(
    'seat_sites',
    ROWS.seat_sites(invitedSeatId, site2, accountId),
    { seat_id: invitedSeatId, site_id: site2 },
    'site2',
  );

  return { accountId, ownerId, ownerSeatId, scopedUserId, scopedSeatId, site1, site2, seeded };
}

/** The catalog's constraint names and definitions on `table`, by contype. */
export async function constraints(
  db: Db,
  table: string,
  contype: 'c' | 'f' | 'u' | 'p' = 'c',
): Promise<{ name: string; def: string; columns: string[] }[]> {
  const { rows } = await db.query<{ name: string; def: string; columns: string[] }>(
    `select k.conname as name, pg_get_constraintdef(k.oid) as def,
            array(select a.attname::text from unnest(k.conkey) c(n)
                    join pg_attribute a on a.attrelid = k.conrelid and a.attnum = c.n order by 1) as columns
       from pg_constraint k join pg_class r on r.oid = k.conrelid
       join pg_namespace s on s.oid = r.relnamespace
      where s.nspname = 'public' and r.relname = $1 and k.contype = $2
      order by k.conname`,
    [table, contype],
  );
  return rows;
}

/**
 * The value set of an enum CHECK on one column: `col = ANY (ARRAY['a'::text, ...])`, or for an
 * array column `col <@ ARRAY['a'::text, ...]`. Null when the definition is anything else.
 */
export function enumSetOf(def: string): string[] | null {
  // `col in ('a', 'b')` is stored as `= ANY (ARRAY[…])`; a one-value `in ('a')` as `= 'a'::text`.
  const m =
    /^CHECK \(\(?"?\w+"? (?:= ANY \(ARRAY\[(.*)\]\)|<@ ARRAY\[(.*)\]|= ('[^']*'::text))\)\)?$/.exec(
      def,
    );
  if (!m) return null;
  const body = m[1] ?? m[2] ?? m[3] ?? '';
  return [...body.matchAll(/'([^']*)'::text/g)].map((x) => x[1]!).sort();
}
