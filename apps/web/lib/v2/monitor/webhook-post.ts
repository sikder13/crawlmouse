/**
 * The network side of an outgoing webhook (issue #659): resolving a destination's host, and one POST.
 *
 * `webhookPoster` makes one lookup per attempt, inside the connection: `createSafeLookup` hands the
 * socket the addresses it checked, so there is no second lookup for a changed answer to reach. Each
 * address is held to `isPublicIp` too. Node verifies the certificate against the host name. `https`
 * follows no redirect, and the answer's body is not read. A failure is a short code; no error's text
 * leaves this module, since it can name an address.
 */
import { promises as dns } from 'node:dns';
import { request as httpsRequest, type RequestOptions } from 'node:https';
import type { ClientRequest, IncomingMessage } from 'node:http';
import { createSafeLookup, type DnsResolver } from '@crawlmouse/engine';
import { checkWebhookUrl, isPublicIp } from './webhook-url';

export const WEBHOOK_TIMEOUT_MS = 10_000;

export type AddressRefusal = 'dns_failed' | 'address_refused';

class RefusedAddress extends Error {
  constructor(readonly reason: AddressRefusal) {
    super(reason);
    this.name = 'RefusedAddress';
  }
}

const systemResolver: DnsResolver = async (host) =>
  (await dns.lookup(host, { all: true })).map((r) => r.address);

/** `resolve`, throwing `RefusedAddress` for no answer or for any address that is not public. */
const publicOnly =
  (resolve: DnsResolver): DnsResolver =>
  async (host) => {
    const addresses = await resolve(host).catch(() => []);
    if (addresses.length === 0) throw new RefusedAddress('dns_failed');
    if (!addresses.every(isPublicIp)) throw new RefusedAddress('address_refused');
    return addresses;
  };

/** The host as DNS and the certificate name it: a trailing dot is the same name. */
const hostOf = (url: URL) => url.hostname.replace(/\.+$/, '');

export type ResolveHost = (url: string) => Promise<AddressRefusal | null>;

/** Whether an accepted URL's host resolves, to public addresses alone: null when it does. */
export function hostResolver(resolve: DnsResolver = systemResolver): ResolveHost {
  return async (url) => {
    try {
      await publicOnly(resolve)(hostOf(new URL(url)));
      return null;
    } catch (e) {
      if (e instanceof RefusedAddress) return e.reason;
      throw e;
    }
  };
}

export type PostResult =
  | { ok: true; httpStatus: number }
  | { ok: false; httpStatus: number | null; reason: string; errorCode: string };

export type PostWebhook = (
  url: string,
  body: Buffer,
  headers: Readonly<Record<string, string>>,
) => Promise<PostResult>;

export interface PostDeps {
  resolve: DnsResolver;
  request: (options: RequestOptions, onResponse: (res: IncomingMessage) => void) => ClientRequest;
  timeoutMs: number;
}

const failed = (reason: string, errorCode = reason, httpStatus: number | null = null) =>
  ({ ok: false, httpStatus, reason, errorCode }) as const;

const TLS_CODE = /^(ERR_TLS|ERR_SSL|CERT_|UNABLE_TO_|DEPTH_ZERO_|SELF_SIGNED_|EPROTO$|HOSTNAME_)/;

function failureOf(e: unknown, timedOut: boolean): PostResult {
  if (e instanceof RefusedAddress) return failed(e.reason);
  if (timedOut) return failed('timeout');
  const code = (e as { code?: unknown } | null)?.code;
  return failed(typeof code === 'string' && TLS_CODE.test(code) ? 'tls_failed' : 'network');
}

function answerOf(status: number): PostResult {
  if (status >= 200 && status < 300) return { ok: true, httpStatus: status };
  // The column holds 100 to 599.
  const stored = status >= 100 && status <= 599 ? status : null;
  const redirect = status >= 300 && status < 400;
  return failed(redirect ? 'redirect' : 'http_error', `http_${status}`, stored);
}

export function webhookPoster(over: Partial<PostDeps> = {}): PostWebhook {
  const deps: PostDeps = {
    resolve: systemResolver,
    request: httpsRequest,
    timeoutMs: WEBHOOK_TIMEOUT_MS,
    ...over,
  };
  return (input, body, headers) => {
    const checked = checkWebhookUrl(input);
    if (!checked.ok) return Promise.resolve(failed('url_refused'));
    const url = new URL(checked.url);
    const host = hostOf(url);
    // Covers the lookup, the connection and the wait for an answer together.
    const signal = AbortSignal.timeout(deps.timeoutMs);
    return new Promise((resolve) => {
      const fail = (e: unknown) => resolve(failureOf(e, signal.aborted));
      try {
        const req = deps.request(
          {
            protocol: 'https:',
            hostname: host,
            servername: host,
            port: url.port === '' ? 443 : Number(url.port),
            path: `${url.pathname}${url.search}`,
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Content-Length': String(body.length),
              'User-Agent': 'Crawlmouse-Webhook/1',
              ...headers,
            },
            // No shared agent: a kept-alive socket would skip the lookup.
            agent: false,
            lookup: createSafeLookup(publicOnly(deps.resolve)),
            signal,
          },
          (res) => {
            resolve(answerOf(res.statusCode ?? 0));
            // The body is cut off unread, which the stream may report as an error.
            res.on('error', () => undefined);
            res.destroy();
          },
        );
        req.on('error', fail);
        req.end(body);
      } catch (e) {
        fail(e);
      }
    });
  };
}
