/**
 * The two spellings of a watched page's address, with and without its trailing slash (issue #808): a
 * site can serve one and answer 404 to the other. What our records say of an address, and the one
 * request that asks it.
 */
import { createHash } from 'node:crypto';
import { canonicalizeUrl, type safeFetch } from '@crawlmouse/engine/v2/pipeline';
import type { SupabaseClient } from '@supabase/supabase-js';
import { WATCHED_URL_MAX } from './watched-page-address';

/** `url` with or without a trailing slash on its path; its query is kept. */
export function spelled(url: string, slash: boolean): string {
  const u = new URL(url);
  const bare = u.pathname.replace(/\/+$/, '');
  if (bare !== '') u.pathname = slash ? `${bare}/` : bare;
  return u.href;
}

export const endsInSlash = (url: string): boolean => new URL(url).pathname.endsWith('/');

/** The address's other spelling; null for the root, which has one, and for one too long to store. */
export function otherSpelling(url: string): string | null {
  if (/^\/*$/.test(new URL(url).pathname)) return null;
  const other = spelled(url, !endsInSlash(url));
  return other.length > WATCHED_URL_MAX ? null : other;
}

export const isGone = (status: number | null): boolean => status === 404 || status === 410;
export const isServed = (status: number | null): boolean =>
  status !== null && status >= 200 && status < 300;

// ── the request ──────────────────────────────────────────────────────────────────────────────

/** The browser control's request, as the worker sends it (packages/worker/src/identities.ts). */
const CONTROL_HEADERS = {
  'user-agent':
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
};
/** One address's time, over every redirect it makes. */
export const ASK_MAX_MS = 4_000;
const REDIRECTS_MAX = 5;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

/**
 * The status the address answers a browser, after its redirects. Null when that is not known: no
 * answer in time, a redirect loop, or a redirect to another host, which is not requested.
 */
export async function askPage(fetch: typeof safeFetch, url: string): Promise<number | null> {
  const { host } = new URL(url);
  const until = Date.now() + ASK_MAX_MS;
  const asked = new Set<string>();
  let current = url;
  try {
    while (!asked.has(current) && asked.size <= REDIRECTS_MAX) {
      const left = until - Date.now();
      if (left <= 0) return null;
      asked.add(current);
      const r = await fetch(current, {
        followRedirects: false,
        headers: CONTROL_HEADERS,
        keepBytes: 1024,
        timeoutMs: left,
        totalDeadlineMs: left,
      });
      const { location } = r.headers;
      if (!REDIRECT_STATUSES.has(r.status) || !location) return r.status;
      const next = new URL(location, current);
      next.hash = '';
      if (!/^https?:$/.test(next.protocol) || next.host !== host) return null;
      current = next.href;
    }
  } catch {
    // No answer says nothing of the address.
  }
  return null;
}

// ── the records ──────────────────────────────────────────────────────────────────────────────

const failed = (what: string, error: { code?: string } | null): void => {
  if (error) throw new Error(`watched pages: reading ${what}: ${error.code ?? 'error'}`);
};

/** `page_results.url_hash` of an address: its canonical spelling's, under either scheme. */
const hashesOf = (url: string): string[] =>
  ['https:', 'http:'].map((forceScheme) =>
    createHash('sha256').update(canonicalizeUrl(url, { forceScheme }), 'utf8').digest('hex'),
  );

interface AuditedPage {
  final_url: string | null;
  status_code: number;
}

/** The rows some of the site's full audits hold of these addresses, in either spelling. */
async function auditedPages(
  sb: SupabaseClient,
  checkIds: readonly string[],
  urls: readonly string[],
): Promise<AuditedPage[]> {
  if (checkIds.length === 0) return [];
  const { data, error } = await sb
    .from('page_results')
    .select('url, final_url, status_code')
    .in('check_id', [...checkIds])
    .in('url_hash', urls.flatMap(hashesOf));
  failed('page results', error);
  return (data ?? []) as AuditedPage[];
}

/** The site's full audits that ended with results, newest first. */
async function audits(sb: SupabaseClient, siteId: string, limit: number): Promise<string[]> {
  const { data, error } = await sb
    .from('checks')
    .select('id')
    .eq('site_id', siteId)
    .in('status', ['finished', 'partial'])
    .order('finished_at', { ascending: false })
    .limit(limit);
  failed('checks', error);
  return ((data ?? []) as { id: string }[]).map((c) => c.id);
}

/**
 * The address the site's latest full audit was answered at for this page, or null where it has none:
 * the same page (path and query, whatever the trailing slash) on the same host, answered 2xx. A page
 * the audit was redirected from to a different one is not renamed: two watched pages would then be one
 * address, which a look reads once.
 */
export async function auditedAddress(
  sb: SupabaseClient,
  siteId: string,
  url: string,
): Promise<string | null> {
  const rows = await auditedPages(sb, await audits(sb, siteId, 1), [url]);
  const pageOf = (u: string) => canonicalizeUrl(u, { forceScheme: 'https:' });
  for (const { final_url, status_code } of rows) {
    if (final_url === null || !isServed(status_code)) continue;
    const at = new URL(final_url);
    at.hash = '';
    if (at.host !== new URL(url).host || at.href.length > WATCHED_URL_MAX) continue;
    if (pageOf(at.href) === pageOf(url)) return at.href;
  }
  return null;
}

export interface AddedAddress {
  url: string;
  /** What it answered, when that is a page or its absence; null when it was not asked or is not known. */
  status: number | null;
}

/**
 * The address to store for a page being added, and what it answers now. The latest full audit's
 * spelling comes first, then the one typed; one that answers 404 or 410 and never worked for us is
 * asked at its other spelling, once. `mayAsk` false: nothing is requested.
 */
export async function addressToAdd(
  sb: SupabaseClient,
  fetch: typeof safeFetch,
  site: { id: string },
  typed: { url: string; path: string },
  mayAsk: () => Promise<boolean>,
): Promise<AddedAddress> {
  const url = (await auditedAddress(sb, site.id, typed.url)) ?? typed.url;
  if (!(await mayAsk())) return { url, status: null };
  const status = await askPage(fetch, url);
  if (isServed(status)) return { url, status };
  if (!isGone(status)) return { url, status: null };
  const other = otherSpelling(url);
  if (other !== null) {
    const page = { id: 'new', url, path: typed.path, status: null };
    if (!(await answeredBefore(sb, site.id, [page])).has(page.id)) {
      const there = await askPage(fetch, other);
      if (isServed(there)) return { url: other, status: there };
    }
  }
  return { url, status };
}

/** How many of a site's full audits are asked whether an address ever answered. */
const AUDITS_ASKED = 100;
const SERVED_LINE = /^status 2\d\d$/;

/** The most characters of paths one request filters by: they go in its URL. */
const LIST_CHARS = 4096;
function shortLists(paths: readonly string[]): string[][] {
  const lists: string[][] = [];
  let room = 0;
  for (const path of paths) {
    if (path.length > room) {
      lists.push([]);
      room = LIST_CHARS;
    }
    lists.at(-1)!.push(path);
    room -= path.length;
  }
  return lists;
}

export interface KnownPage {
  id: string;
  url: string;
  path: string;
  /** What it answered when it was last read; null before that. */
  status: number | null;
}

/**
 * The pages whose address has answered 2xx for us, by id, from what is stored already:
 * - the page's last state;
 * - a change of the page that names a 2xx status before or after it. Each move away from one is
 *   recorded as a change ("status 200"), so a page read as 404 again and again is still known;
 * - a full audit answered 2xx at exactly this spelling. One answered at the other is no proof.
 *
 * A page last read as 2xx needs no query, and none is made when there is no other.
 */
export async function answeredBefore(
  sb: SupabaseClient,
  siteId: string,
  pages: readonly KnownPage[],
): Promise<Set<string>> {
  const known = new Set(pages.filter((p) => isServed(p.status)).map((p) => p.id));
  const unknown = () => pages.filter((p) => !known.has(p.id));
  if (unknown().length === 0) return known;

  const served = new Set<string>();
  for (const paths of shortLists(unknown().map((p) => p.path))) {
    const { data, error } = await sb
      .from('changes')
      .select('where, before, after')
      .eq('site_id', siteId)
      .in('where', paths)
      // The move to what the page answers now is among its latest, should there be more than one read's.
      .order('detected_at', { ascending: false });
    failed('changes', error);
    for (const c of (data ?? []) as { where: string; before: unknown; after: unknown }[]) {
      const lines = [c.before, c.after].flat();
      if (lines.some((l) => typeof l === 'string' && SERVED_LINE.test(l))) served.add(c.where);
    }
  }
  for (const p of unknown()) if (served.has(p.path)) known.add(p.id);
  if (unknown().length === 0) return known;

  const rows = await auditedPages(
    sb,
    await audits(sb, siteId, AUDITS_ASKED),
    unknown().map((p) => p.url),
  );
  const answered = new Set(
    rows.flatMap((r) =>
      r.final_url !== null && isServed(r.status_code) ? [new URL(r.final_url).href] : [],
    ),
  );
  for (const p of unknown()) if (answered.has(new URL(p.url).href)) known.add(p.id);
  return known;
}
