/**
 * hook.lab.crawlmouse.com: a receiver for test webhooks. `POST /in/<token>` writes the delivery to the
 * function's log as one `LABHOOK {json}` line, and tests read it back from that log: nothing is stored.
 * `?fail=<status>` logs the delivery and answers that status. vercel.json rewrites the host here.
 *
 * The token is LAB_WEBHOOK_RECEIVER_TOKEN in the Vercel project's environment. Without a good one the
 * host answers 404 to everything, as the lab does for a page it does not have.
 */
import { createHash, timingSafeEqual } from 'node:crypto';

export const HOST = 'hook.lab.crawlmouse.com';
export const MAX_BODY_BYTES = 256 * 1024;
const MIN_TOKEN_LENGTH = 24;
const FAILS = [400, 404, 410, 429, 500, 502, 503];
const HTML = 'text/html; charset=utf-8';
const JSON_TYPE = 'application/json; charset=utf-8';
const NOT_FOUND =
  '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Not found</title></head>' +
  '<body><h1>Page not found</h1><p>There is no page at this address.</p></body></html>\n';

const sha256 = (s) => createHash('sha256').update(s).digest();

/** Compares digests, so neither the time taken nor a length mismatch tells how close a guess was. */
const tokenMatches = (given, token) =>
  typeof token === 'string' &&
  token.length >= MIN_TOKEN_LENGTH &&
  timingSafeEqual(sha256(given), sha256(token));

const kept = (name) =>
  name.startsWith('x-crawlmouse-') || name === 'content-type' || name === 'user-agent';

const json = (status, value, headers = {}) => ({
  status,
  type: JSON_TYPE,
  headers,
  body: JSON.stringify(value),
  line: null,
});

/**
 * What the receiver answers, and the line it logs (`line`, null for none). `body` is the raw body, or
 * null when it was over MAX_BODY_BYTES; `token` is the configured one; `now` is in milliseconds.
 */
export function answer({ host, method, path, fail, headers, body, token, now }) {
  // The token is the path's second part, so /other/<token> is a known caller at a wrong address (405).
  const given = String(path ?? '').split('/')[2] ?? '';
  if (host !== HOST || !tokenMatches(given, token)) {
    return { status: 404, type: HTML, headers: {}, body: NOT_FOUND, line: null };
  }
  if (method !== 'POST' || path !== `/in/${given}`) {
    return json(405, { ok: false, error: 'method_not_allowed' }, { allow: 'POST' });
  }
  if (body === null) return json(413, { ok: false, error: 'body_too_large' });

  const failStatus = FAILS.find((status) => String(status) === fail) ?? null;
  const delivery = {
    at: new Date(now).toISOString(),
    path: '/in',
    fail: failStatus,
    headers: Object.fromEntries(
      Object.entries(headers)
        .map(([name, value]) => [name.toLowerCase(), value])
        .filter(([name]) => kept(name)),
    ),
    body,
  };
  const out =
    failStatus === null
      ? json(200, { ok: true })
      : json(failStatus, { ok: false, fail: failStatus });
  return { ...out, line: `LABHOOK ${JSON.stringify(delivery)}` };
}

/**
 * The body as it was sent, or null when it is over the cap. The rest of a large body is read and
 * dropped, because leaving the loop early would close the connection before the 413 is sent. Vercel's
 * `req.body` is not used: it is parsed, and a signature covers the raw bytes.
 */
async function rawBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size <= MAX_BODY_BYTES) chunks.push(chunk);
  }
  return size > MAX_BODY_BYTES ? null : Buffer.concat(chunks).toString('utf8');
}

export default async function handler(req, res) {
  const clean = (h) =>
    String(h ?? '')
      .toLowerCase()
      .split(':')[0];
  const own = clean(req.headers.host);
  const query = new URL(req.url, `https://${HOST}`).searchParams;
  const out = answer({
    host: own === HOST ? own : clean(req.headers['x-forwarded-host']),
    method: req.method,
    path: query.get('path'),
    fail: query.get('fail'),
    headers: req.headers,
    body: await rawBody(req),
    token: process.env.LAB_WEBHOOK_RECEIVER_TOKEN,
    now: Date.now(),
  });
  if (out.line !== null) console.log(out.line);
  res.statusCode = out.status;
  res.setHeader('content-type', out.type);
  res.setHeader('cache-control', 'no-store');
  // Set here too: the lab's own route leaves it off for a user agent that names Crawlmouse.
  res.setHeader('x-robots-tag', 'noindex');
  for (const [name, value] of Object.entries(out.headers)) res.setHeader(name, value);
  res.end(out.body);
}
