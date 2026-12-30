/**
 * Which URLs a webhook may be sent to (S-645): one rule for saving a webhook and for sending to it.
 * Pure: it resolves no name and sends nothing. Called by nothing yet.
 *
 * `checkWebhookUrl` reads the URL. A public name can still resolve to a private address, so a sender
 * also checks each address the name resolved to with `isPublicIp`, and connects to one it checked.
 */
import { isPrivateOrReservedIp } from '@crawlmouse/engine';

/** The longest URL accepted, as given and as normalised. */
export const WEBHOOK_URL_MAX = 2048;

export type WebhookUrlRefusal =
  | 'too_long'
  | 'not_a_url'
  | 'not_https'
  | 'credentials'
  | 'no_host'
  | 'ip_address'
  | 'local_host';

/** `url` is the normalised form: store and send to it, not the text it was read from. */
export type WebhookUrlAnswer = { ok: true; url: string } | { ok: false; reason: WebhookUrlRefusal };

/** Names that are not on the public internet: each of these, and every name under it. */
const LOCAL_SUFFIXES = ['localhost', 'local', 'internal', 'home.arpa'];

const isLocalName = (host: string) =>
  !host.includes('.') || LOCAL_SUFFIXES.some((s) => host === s || host.endsWith(`.${s}`));

const refuse = (reason: WebhookUrlRefusal): WebhookUrlAnswer => ({ ok: false, reason });

export function checkWebhookUrl(input: string): WebhookUrlAnswer {
  const text = input.trim();
  if (text.length > WEBHOOK_URL_MAX) return refuse('too_long');
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return refuse('not_a_url');
  }
  if (url.protocol !== 'https:') return refuse('not_https');
  // The parser reads `https:///a.example/b` as the host a.example; here its host is empty.
  if (!/^https:\/\/[^/\\]/i.test(text)) return refuse('no_host');
  if (url.username !== '' || url.password !== '') return refuse('credentials');
  // The parser has lower-cased the host and written an IPv4 address in any notation (decimal, octal,
  // hex, short) as four decimal parts, and an IPv6 address in brackets.
  const host = url.hostname.replace(/\.+$/, '');
  if (host === '') return refuse('no_host');
  if (host.startsWith('[') || /^[\d.]+$/.test(host)) return refuse('ip_address');
  if (isLocalName(host)) return refuse('local_host');
  if (url.href.length > WEBHOOK_URL_MAX) return refuse('too_long');
  return { ok: true, url: url.href };
}

/**
 * True for an address a webhook may connect to. The engine's fetch guard decides, from its table of
 * private, loopback, link-local, multicast, documentation and reserved ranges; text that is not an
 * address is not public. That guard reads an IPv4-mapped IPv6 address by the IPv4 address it carries.
 * Here a mapped address is refused whatever it carries.
 */
export function isPublicIp(ip: string): boolean {
  if (isPrivateOrReservedIp(ip)) return false;
  // The parser writes every spelling of a mapped address as `::ffff:` and two groups.
  return !(ip.includes(':') && new URL(`http://[${ip}]/`).hostname.startsWith('[::ffff:'));
}
