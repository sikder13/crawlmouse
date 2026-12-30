import fc from 'fast-check';
import { afterEach, describe, expect, it } from 'vitest';
import {
  PUBLIC_IP as PUBLIC,
  receiver as listen,
  type Answer,
} from './test-support/webhook-receiver';
import { hostResolver, webhookPoster } from './webhook-post';
import { checkWebhookUrl, isPublicIp } from './webhook-url';

// S1 to S12 of issue #659: what a webhook may be saved for and connect to. DNS is a function here, and
// the receiver is on this machine (test-support/webhook-receiver.ts).

const URL_A = 'https://receiver.lab.crawlmouse.com/in?k=v';

/** What saving does: the URL's own check, then its host's addresses. */
async function saves(url: string, addresses: string[] = [PUBLIC]): Promise<string> {
  const checked = checkWebhookUrl(url);
  if (!checked.ok) return checked.reason;
  return (await hostResolver(async () => addresses)(checked.url)) ?? 'saved';
}

const open: { close(): Promise<void> }[] = [];
afterEach(async () => {
  for (const r of open.splice(0)) await r.close();
});
async function receiver(answer: Answer) {
  const r = await listen(answer);
  open.push(r);
  return r;
}

const BODY = Buffer.from('{"a":1}');
const HEADERS = { 'X-Crawlmouse-Signature': 'v1=00' };

describe('an address a webhook may be saved for', () => {
  it('saves a public https name', async () => {
    expect(await saves(URL_A)).toBe('saved');
  });

  it.each([
    'http://a.lab.crawlmouse.com/',
    'file:///etc/hosts',
    'gopher://a.lab.crawlmouse.com/',
    'ftp://a.lab.crawlmouse.com/',
    'javascript:alert(1)',
  ])('S1: refuses the scheme of %s', async (url) => {
    expect(await saves(url)).toBe('not_https');
  });

  it.each(['127.0.0.1', '127.1', '0.0.0.0', 'localhost', 'localhost.'])(
    'S2: refuses loopback and unspecified %s',
    async (host) => {
      expect(await saves(`https://${host}/`)).toMatch(/^(ip_address|local_host)$/);
    },
  );

  it.each(['10.0.0.1', '172.16.0.1', '172.31.255.255', '192.168.1.1', '100.64.0.1'])(
    'S3: refuses private %s, as a host and as an answer',
    async (ip) => {
      expect(await saves(`https://${ip}/`)).toBe('ip_address');
      expect(await saves(URL_A, [ip])).toBe('address_refused');
    },
  );

  it.each(['169.254.169.254', '169.254.0.1', 'metadata.google.internal'])(
    'S4: refuses link-local and metadata %s',
    async (host) => {
      expect(await saves(`https://${host}/`)).toMatch(/^(ip_address|local_host)$/);
    },
  );

  it.each([
    '[::1]',
    '[::]',
    '[fc00::1]',
    '[fd00::1]',
    '[fe80::1]',
    '[fe80::1%25eth0]',
    '[::ffff:127.0.0.1]',
    '[::ffff:169.254.169.254]',
    '[64:ff9b::a9fe:a9fe]',
  ])('S5: refuses IPv6 %s, as a host and as an answer', async (host) => {
    expect(await saves(`https://${host}/`)).toMatch(/^(ip_address|not_a_url)$/);
    expect(await saves(URL_A, [host.slice(1, -1).replace('%25', '%')])).toBe('address_refused');
  });

  it.each([
    ['decimal', '2130706433', 'ip_address'],
    ['hex', '0x7f000001', 'ip_address'],
    ['octal', '0177.0.0.1', 'ip_address'],
    ['mixed', '0x7f.1', 'ip_address'],
    ['percent-encoded', '%6c%6f%63%61%6c%68%6f%73%74', 'local_host'],
    ['capitals', 'LOCALHOST', 'local_host'],
    ['a trailing dot on a local name', 'metadata.google.internal.', 'local_host'],
    ['a trailing dot on an address', '127.0.0.1.', 'ip_address'],
  ])('S6: reads a host written as %s', async (_, host, reason) => {
    expect(await saves(`https://${host}/`)).toBe(reason);
  });

  it('S6: looks a trailing dot up as the name without it, and judges its answer', async () => {
    const asked: string[] = [];
    const resolve = hostResolver(async (host) => (asked.push(host), ['10.0.0.1']));
    expect(await resolve('https://example.lab.crawlmouse.com./')).toBe('address_refused');
    expect(asked).toEqual(['example.lab.crawlmouse.com']);
  });

  it.each(['https://hooks.slack.com@169.254.169.254/', 'https://user:pass@a.lab.crawlmouse.com/'])(
    'S7: refuses userinfo in %s',
    async (url) => {
      expect(await saves(url)).toBe('credentials');
    },
  );

  it('S8: refuses a public name with a private answer, alone or beside a public one', async () => {
    expect(await saves(URL_A, ['192.168.1.1'])).toBe('address_refused');
    expect(await saves(URL_A, [PUBLIC, '10.0.0.1'])).toBe('address_refused');
  });

  it('S11: a name that does not resolve is a code, whether the lookup answers nothing or throws', async () => {
    expect(await saves(URL_A, [])).toBe('dns_failed');
    const throws = hostResolver(async () => {
      throw new Error('getaddrinfo ENOTFOUND receiver.lab.crawlmouse.com');
    });
    expect(await throws(URL_A)).toBe('dns_failed');
  });

  it('S12: refuses every private or reserved address, userinfo URL and other scheme', async () => {
    const octet = fc.integer({ min: 0, max: 255 });
    const group = fc.integer({ min: 0, max: 0xffff }).map((n) => n.toString(16));
    const v4 = fc.oneof(
      fc.tuple(fc.constantFrom(0, 10, 127), octet, octet, octet),
      fc.tuple(fc.constant(172), fc.integer({ min: 16, max: 31 }), octet, octet),
      fc.tuple(fc.constant(192), fc.constant(168), octet, octet),
      fc.tuple(fc.constant(169), fc.constant(254), octet, octet),
      fc.tuple(fc.constant(100), fc.integer({ min: 64, max: 127 }), octet, octet),
      fc.tuple(fc.integer({ min: 224, max: 255 }), octet, octet, octet),
    );
    const v6 = fc
      .tuple(fc.constantFrom('fc00', 'fd12', 'fe80', 'ff02', '2001:db8'), group, group)
      .map(([head, a, b]) => `${head}::${a}:${b}`);
    await fc.assert(
      fc.asyncProperty(
        fc.oneof(
          v4.map((p) => p.join('.')),
          v6,
        ),
        async (ip) => {
          expect(isPublicIp(ip)).toBe(false);
          expect(await saves(URL_A, [ip])).toBe('address_refused');
          expect(await saves(`https://${ip.includes(':') ? `[${ip}]` : ip}/`)).toBe('ip_address');
        },
      ),
    );
    const word = fc.stringMatching(/^[a-z]{1,8}$/);
    await fc.assert(
      fc.asyncProperty(word, word, async (user, pass) => {
        expect(await saves(`https://${user}:${pass}@a.lab.crawlmouse.com/`)).toBe('credentials');
      }),
    );
    await fc.assert(
      fc.asyncProperty(
        word.filter((s) => s !== 'https'),
        async (scheme) => {
          expect(await saves(`${scheme}://a.lab.crawlmouse.com/`)).toBe('not_https');
        },
      ),
    );
  });
});

describe('one attempt', () => {
  it('posts the bytes and headers it was given, to an address its one lookup checked', async () => {
    const r = await receiver({ status: 204 });
    let lookups = 0;
    const post = webhookPoster({
      request: r.request,
      resolve: async () => (lookups++, [PUBLIC]),
    });
    expect(await post(URL_A, BODY, HEADERS)).toEqual({ ok: true, httpStatus: 204 });
    expect(r.got).toHaveLength(1);
    expect(r.got[0]).toMatchObject({ path: '/in?k=v', body: BODY });
    expect(r.got[0]!.headers['x-crawlmouse-signature']).toBe('v1=00');
    expect(lookups).toBe(1);
    expect(r.connected).toEqual([PUBLIC]);
  });

  it('keeps the certificate check on the host name, on a socket of its own', async () => {
    const r = await receiver({ status: 200 });
    const post = webhookPoster({ request: r.request, resolve: async () => [PUBLIC] });
    await post('https://receiver.lab.crawlmouse.com.:8443/', BODY, {});
    expect(r.options[0]).toMatchObject({
      protocol: 'https:',
      hostname: 'receiver.lab.crawlmouse.com',
      servername: 'receiver.lab.crawlmouse.com',
      port: 8443,
      agent: false,
    });
    expect(r.options[0]).not.toHaveProperty('rejectUnauthorized');
    expect(r.options[0]).not.toHaveProperty('checkServerIdentity');
  });

  it('S9: a name that was public when saved and is private now gets nothing', async () => {
    const answers = [[PUBLIC], ['127.0.0.1'], [PUBLIC, '169.254.169.254']];
    const resolve = async () => answers.shift()!;
    expect(await hostResolver(resolve)(URL_A)).toBeNull();
    const r = await receiver({ status: 200 });
    const post = webhookPoster({ request: r.request, resolve });
    const refused = {
      ok: false,
      httpStatus: null,
      reason: 'address_refused',
      errorCode: 'address_refused',
    };
    expect(await post(URL_A, BODY, HEADERS)).toEqual(refused);
    expect(await post(URL_A, BODY, HEADERS)).toEqual(refused);
    expect(r.got).toEqual([]);
    expect(r.connected).toEqual([]);
  });

  it.each([301, 302, 307, 308])(
    'S10: a %i to a private, loopback or metadata address, or to http, is a failure and is not followed',
    async (status) => {
      for (const location of [
        'https://127.0.0.1/x',
        'https://10.0.0.1/x',
        'https://169.254.169.254/latest',
        'http://receiver.lab.crawlmouse.com/x',
      ]) {
        const r = await receiver({ status, location });
        const post = webhookPoster({ request: r.request, resolve: async () => [PUBLIC] });
        expect(await post(URL_A, BODY, HEADERS)).toEqual({
          ok: false,
          httpStatus: status,
          reason: 'redirect',
          errorCode: `http_${status}`,
        });
        expect(r.got.map((g) => g.path)).toEqual(['/in?k=v']);
        expect(r.options).toHaveLength(1);
      }
    },
  );

  it('K4: a refusal, a lost connection, a certificate and a slow receiver are short codes', async () => {
    const r = await receiver({ status: 500, body: 'x'.repeat(100_000) });
    const post = webhookPoster({ request: r.request, resolve: async () => [PUBLIC] });
    expect(await post(URL_A, BODY, {})).toEqual({
      ok: false,
      httpStatus: 500,
      reason: 'http_error',
      errorCode: 'http_500',
    });

    const throwing = (code: string) =>
      webhookPoster({
        request: () => {
          throw Object.assign(new Error(`failed for ${URL_A}`), { code });
        },
        resolve: async () => [PUBLIC],
      })(URL_A, BODY, {});
    expect(await throwing('ECONNREFUSED')).toMatchObject({ reason: 'network' });
    expect(await throwing('CERT_HAS_EXPIRED')).toMatchObject({ reason: 'tls_failed' });
    expect(await throwing('ERR_TLS_CERT_ALTNAME_INVALID')).toMatchObject({ reason: 'tls_failed' });

    const slow = await receiver('silent');
    const hurried = webhookPoster({
      request: slow.request,
      resolve: async () => [PUBLIC],
      timeoutMs: 100,
    });
    expect(await hurried(URL_A, BODY, {})).toMatchObject({ reason: 'timeout' });
  });

  it('checks the URL again before it looks anything up', async () => {
    const r = await receiver({ status: 200 });
    const post = webhookPoster({ request: r.request, resolve: async () => [PUBLIC] });
    expect(await post('https://127.0.0.1/', BODY, {})).toMatchObject({ reason: 'url_refused' });
    expect(r.options).toEqual([]);
  });
});
