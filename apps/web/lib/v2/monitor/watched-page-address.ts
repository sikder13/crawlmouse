/**
 * The address of a page to watch (issue #696), from what a person typed: an absolute http or https
 * URL, or a path on the site. It has to be on the site's own host, by the comparison the look makes
 * before it reads a page (`postable`, ./watched-pages-look.ts), so another host, a subdomain, a port
 * and an IP address are all refused. Nothing is looked up or fetched here.
 */
import { isIP } from 'node:net';
import { canonicalizeUrl } from '@crawlmouse/engine/v2/pipeline';

/** The database's own bound on `watched_pages.url` and `path`. */
export const WATCHED_URL_MAX = 2048;
/**
 * The longest path, its query included, a page is added with. The path is what a watched page is
 * called in the table, the timeline and the alerts. Of 57,447 pages in production's audits on
 * 2 Jan 2027 the longest address, host included, had 190 characters.
 */
export const WATCHED_PATH_MAX = 300;

export type PageAddress =
  | { ok: true; url: string; path: string }
  | { ok: false; why: 'empty' | 'too_long' | 'not_an_address' | 'other_host' };

const refused = (why: Extract<PageAddress, { ok: false }>['why']): PageAddress => ({
  ok: false,
  why,
});

const CONTROL = /[\u0000-\u001f\u007f]/;
const ABSOLUTE = /^https?:\/\/([^/?#\\]*)/i;

/**
 * `path` is the page's identity, unique for a site: the canonical path and query, without a fragment
 * or a trailing slash. `url` is what is read: as typed, without the fragment, since a site may
 * redirect one spelling to the other.
 */
export function pageAddress(typed: string, host: string): PageAddress {
  const input = typed.trim();
  if (input === '') return refused('empty');
  if (input.length > WATCHED_URL_MAX) return refused('too_long');
  // The URL parser drops a tab or a line break, so what is stored would not be what was typed.
  if (CONTROL.test(input)) return refused('not_an_address');
  const authority = ABSOLUTE.exec(input)?.[1];
  if (authority === undefined && !input.startsWith('/')) return refused('not_an_address');
  // The parser also drops an empty user name ("https://@host/").
  if (authority?.includes('@')) return refused('not_an_address');

  const base = `https://${host}`;
  if (!URL.canParse(input, base)) return refused('not_an_address');
  const url = new URL(input, base);
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return refused('not_an_address');
  if (url.username || url.password) return refused('not_an_address');
  // The parser has turned a decimal or hex address into a dotted one by now.
  if (url.host !== host || isIP(url.hostname) !== 0 || url.hostname.startsWith('[')) {
    return refused('other_host');
  }

  url.hash = '';
  const canonical = new URL(canonicalizeUrl(url.href));
  const path = `${canonical.pathname}${canonical.search}`;
  // Percent-encoding makes an address longer than it was typed.
  if (url.href.length > WATCHED_URL_MAX || path.length > WATCHED_PATH_MAX) {
    return refused('too_long');
  }
  return { ok: true, url: url.href, path };
}
