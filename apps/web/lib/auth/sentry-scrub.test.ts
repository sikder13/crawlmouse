/**
 * The id in an `/audit/<id>` or `/api/audits/<id>` address is the right to read that check or
 * audit, as the id after `/checks/` is (CC-22b review, sec:S1). The scrubber's other rules, and the
 * SDK's own pipeline, are tested in __tests__/v2/account-door-sentry.test.ts.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { deployHookPath } from '../v2/account/deploy-hook';
import { siteHookPath } from '../v2/account/site-deploy-hook';
import { isShareToken } from '../v2/reports/share';
import { scrubDoorSecrets, sentryBrowserOptions, sentryServerOptions } from './sentry-scrub';

const ID = '0b8c6f8e-3c55-4d1b-9a7a-2f0c4f9d6c11';
const ORIGIN = 'https://crawlmouse.com';

describe('scrubDoorSecrets, an id in an audit address', () => {
  it.each([
    ['the id alone', `/audit/${ID}`, '/audit/[Filtered]'],
    ['a trailing path', `/audit/${ID}/fix/f-1`, '/audit/[Filtered]/fix/f-1'],
    ['a trailing slash', `/audit/${ID}/`, '/audit/[Filtered]/'],
    ['a query', `/audit/${ID}?tab=access#top`, '/audit/[Filtered]?tab=access#top'],
    ['upper case', `/AUDIT/${ID.toUpperCase()}/OVERVIEW`, '/AUDIT/[Filtered]/OVERVIEW'],
    ['encoded slashes', `next=%2Faudit%2F${ID}%2Fmap`, 'next=%2Faudit%2F[Filtered]%2Fmap'],
    ['lower-case encoding', `next=%2faudit%2f${ID}`, 'next=%2faudit%2f[Filtered]'],
    ['encoded twice', `a=%252Faudit%252F${ID}%252Fmap`, 'a=%252Faudit%252F[Filtered]%252Fmap'],
    ['an absolute URL', `${ORIGIN}/audit/${ID}/overview`, `${ORIGIN}/audit/[Filtered]/overview`],
    ['v1’s API path', `GET /api/audits/${ID}/stream`, 'GET /api/audits/[Filtered]/stream'],
    ['a check path, as before', `/api/checks/${ID}/stream`, '/api/checks/[Filtered]/stream'],
    [
      'two in one string',
      `/audit/${ID} from /audit/${ID}/map`,
      '/audit/[Filtered] from /audit/[Filtered]/map',
    ],
  ])('%s', (_, text, scrubbed) => {
    expect(scrubDoorSecrets({ text }).text).toBe(scrubbed);
  });

  it('leaves an id that follows no such path, and a path that only ends in the word', () => {
    for (const text of [ID, `/users/${ID}`, `/myaudit/${ID}`, `/audit-log/${ID}`, `?audit=${ID}`]) {
      expect(scrubDoorSecrets({ text }).text).toBe(text);
    }
  });

  it('in each place an event holds an address: URL, transaction, Referer, breadcrumbs, spans', () => {
    const event = {
      transaction: `GET /audit/${ID}/overview`,
      request: {
        url: `${ORIGIN}/audit/${ID}/overview`,
        headers: { Referer: `${ORIGIN}/audit/${ID}/access`, referer: `${ORIGIN}/audit/${ID}` },
      },
      breadcrumbs: [
        { category: 'navigation', data: { from: `/audit/${ID}/overview`, to: `/audit/${ID}/map` } },
        { category: 'fetch', data: { url: `/api/checks/${ID}/stream`, method: 'GET' } },
        { category: 'console', message: `opened ${ORIGIN}/audit/${ID}/fix/f-1` },
      ],
      spans: [
        { description: `GET /api/checks/${ID}/notify`, data: { 'http.url': `/audit/${ID}` } },
      ],
      contexts: { trace: { data: { 'http.target': `/audit/${ID}/overview?x=1` } } },
    };
    const out = scrubDoorSecrets(event);
    expect(JSON.stringify(out)).not.toContain(ID);
    expect(out.transaction).toBe('GET /audit/[Filtered]/overview');
    expect(out.breadcrumbs[1]!.data).toEqual({
      url: '/api/checks/[Filtered]/stream',
      method: 'GET',
    });
  });
});

describe('scrubDoorSecrets, a seat invitation’s token in its link', () => {
  const TOKEN = 'Ab3_-'.repeat(8) + 'xyz';

  it('the sample is shaped as the tokens are: 43 base64url characters', () => {
    expect(TOKEN).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it.each([
    ['the link', `/invite/${TOKEN}`, '/invite/[Filtered]'],
    ['a transaction name', `GET /invite/${TOKEN}`, 'GET /invite/[Filtered]'],
    ['a query after it', `${ORIGIN}/invite/${TOKEN}?x=1`, `${ORIGIN}/invite/[Filtered]?x=1`],
    ['encoded slashes', `to=%2Finvite%2F${TOKEN}`, 'to=%2Finvite%2F[Filtered]'],
    ['lower-case encoding', `to=%2finvite%2f${TOKEN}`, 'to=%2finvite%2f[Filtered]'],
    ['upper case', `/INVITE/${TOKEN}`, '/INVITE/[Filtered]'],
  ])('%s', (_, text, scrubbed) => {
    expect(scrubDoorSecrets({ text }).text).toBe(scrubbed);
  });

  it('leaves the page the link lands on, and a segment that is not a token', () => {
    for (const text of [
      'GET /invite',
      '/invite?notice=invite_gone',
      `/invite/${TOKEN}x`,
      '/invite/short',
    ]) {
      expect(scrubDoorSecrets({ text }).text).toBe(text);
    }
  });
});

describe('scrubDoorSecrets, a share link’s token in its path', () => {
  // A sample of the token's shape, built so that no scanner reads it as a key.
  const TOKEN = 'Ab3_-'.repeat(4) + 'xy';

  it('the sample is shaped as the tokens are: 22 base64url characters', () => {
    expect(isShareToken(TOKEN)).toBe(true);
  });

  it.each([
    ['the link', `/s/${TOKEN}`, '/s/[Filtered]'],
    ['a transaction name', `GET /s/${TOKEN}`, 'GET /s/[Filtered]'],
    ['a full address with a query', `${ORIGIN}/s/${TOKEN}?x=1`, `${ORIGIN}/s/[Filtered]?x=1`],
    ['encoded slashes', `to=%2Fs%2F${TOKEN}`, 'to=%2Fs%2F[Filtered]'],
    ['lower-case encoding', `to=%2fs%2f${TOKEN}`, 'to=%2fs%2f[Filtered]'],
    ['upper case', `/S/${TOKEN}`, '/S/[Filtered]'],
    ['a Referer header', `referer: ${ORIGIN}/s/${TOKEN}`, `referer: ${ORIGIN}/s/[Filtered]`],
  ])('%s', (_, text, scrubbed) => {
    expect(scrubDoorSecrets({ text }).text).toBe(scrubbed);
  });

  it('leaves the proof page’s address, and a segment that is not a token', () => {
    for (const text of [
      `/s/view/${ID}`,
      'GET /s/view/[reportId]',
      `/s/${TOKEN}x`,
      '/s/short',
      `/reports/${TOKEN}`,
    ]) {
      expect(scrubDoorSecrets({ text }).text).toBe(text);
    }
  });
});

describe('scrubDoorSecrets, a staging site’s deploy hook', () => {
  // A sample of the signature's shape, 32 base64url characters, built so that no scanner reads it.
  const SIG = 'Ab3_-'.repeat(6) + 'xy';
  const HOOK = `${ID}.${SIG}`;

  it('the sample is shaped as the address the page shows', () => {
    expect(deployHookPath(ID, '2026-11-10T00:00:00.000Z', 'k'.repeat(32))).toMatch(
      new RegExp(`^/api/hooks/deploy/${ID}\\.[A-Za-z0-9_-]{32}$`),
    );
  });

  it.each([
    ['the address', `/api/hooks/deploy/${HOOK}`, '/api/hooks/deploy/[Filtered]'],
    ['a POST', `POST /api/hooks/deploy/${HOOK}`, 'POST /api/hooks/deploy/[Filtered]'],
    [
      'a full address with a query',
      `${ORIGIN}/api/hooks/deploy/${HOOK}?x=1`,
      `${ORIGIN}/api/hooks/deploy/[Filtered]?x=1`,
    ],
    [
      'encoded slashes',
      `to=%2Fapi%2Fhooks%2Fdeploy%2F${HOOK}`,
      'to=%2Fapi%2Fhooks%2Fdeploy%2F[Filtered]',
    ],
    ['upper case', `/API/HOOKS/DEPLOY/${HOOK}`, '/API/HOOKS/DEPLOY/[Filtered]'],
  ])('%s', (_, text, scrubbed) => {
    expect(scrubDoorSecrets({ text }).text).toBe(scrubbed);
  });

  it('a kept site’s address goes whole, its 43-character token with it (issue #763)', () => {
    const text = `POST ${ORIGIN}${siteHookPath(ID, 'Ab3_-'.repeat(8) + 'xyz')}?x=1`;
    expect(scrubDoorSecrets({ text }).text).toBe(`POST ${ORIGIN}/api/hooks/deploy/[Filtered]?x=1`);
  });

  it('goes from the request URL the SDK attaches', () => {
    const event = { request: { url: `${ORIGIN}/api/hooks/deploy/${HOOK}` } };
    expect(scrubDoorSecrets(event).request.url).toBe(`${ORIGIN}/api/hooks/deploy/[Filtered]`);
  });

  it('leaves the route’s own name', () => {
    const text = 'POST /api/hooks/deploy/[hook]';
    expect(scrubDoorSecrets({ text }).text).toBe(text);
  });
});

describe('scrubDoorSecrets, a report recipient’s token in its link', () => {
  const TOKEN = 'Ab3_-'.repeat(8) + 'xyz';

  it.each([
    ['the confirmation link', `/s/confirm/${TOKEN}`, '/s/confirm/[Filtered]'],
    ['the pause link', `/s/pause/${TOKEN}`, '/s/pause/[Filtered]'],
    ['a one-click POST', `POST /s/pause/${TOKEN}`, 'POST /s/pause/[Filtered]'],
    ['a full address', `${ORIGIN}/s/confirm/${TOKEN}?x=1`, `${ORIGIN}/s/confirm/[Filtered]?x=1`],
    ['encoded slashes', `to=%2Fs%2Fpause%2F${TOKEN}`, 'to=%2Fs%2Fpause%2F[Filtered]'],
    ['upper case', `/S/PAUSE/${TOKEN}`, '/S/PAUSE/[Filtered]'],
  ])('%s', (_, text, scrubbed) => {
    expect(scrubDoorSecrets({ text }).text).toBe(scrubbed);
  });

  it('leaves the pages the links land on, and a segment that is not a token', () => {
    for (const text of [
      'GET /s/confirm',
      '/s/pause?notice=report_paused',
      `/s/confirm/${TOKEN}x`,
      '/s/pause/short',
      `/s/other/${TOKEN}`,
    ]) {
      expect(scrubDoorSecrets({ text }).text).toBe(text);
    }
  });
});

describe('the SDK options that run the scrubber', () => {
  const event = () => ({ request: { url: `${ORIGIN}/audit/${ID}/overview` } });
  const scrubbedEvent = { request: { url: `${ORIGIN}/audit/[Filtered]/overview` } };

  it('the browser’s: on each event and each transaction', () => {
    const options = sentryBrowserOptions();
    expect(Object.keys(options).sort()).toEqual(['beforeSend', 'beforeSendTransaction']);
    expect(options.beforeSend(event())).toEqual(scrubbedEvent);
    expect(options.beforeSendTransaction(event())).toEqual(scrubbedEvent);
  });

  it('the server’s: on each event and each transaction', () => {
    const options = sentryServerOptions(() => 'integration');
    expect(options.beforeSend(event())).toEqual(scrubbedEvent);
    expect(options.beforeSendTransaction(event())).toEqual(scrubbedEvent);
  });

  // instrumentation-client.ts runs Sentry.init and posthog.init when it is imported, so its source
  // is read (as __tests__/replay-privacy.test.ts does), with comments taken out first.
  it('instrumentation-client.ts spreads the browser’s options into its one Sentry configuration', () => {
    const strip = (src: string) =>
      src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');
    const source = strip(
      readFileSync(resolve(__dirname, '../../instrumentation-client.ts'), 'utf8'),
    );
    const configs = source.match(/configureSentry\(\{[\s\S]*?\}\);/g) ?? [];
    expect(configs).toHaveLength(1);
    expect(configs[0]).toMatch(/\.\.\.sentryBrowserOptions\(\),\s*\}\);$/);
    expect(configs[0]).not.toMatch(/beforeSend/);
    expect(source).not.toMatch(/Sentry\.init\(/);
    // The lazy client initialises the SDK once, with exactly those options.
    const lazy = strip(readFileSync(resolve(__dirname, '../sentry-lazy.ts'), 'utf8'));
    expect(lazy.match(/\.init\(/g)).toHaveLength(1);
    expect(lazy).toMatch(/sdk\.init\(configured\);/);
  });
});

describe('scrubDoorSecrets, a Slack webhook in any shape the stored URL may take (CC-28)', () => {
  it.each([
    [
      'today’s shape',
      'https://hooks.slack.com/services/T0001/B0002/SLACKSECRETabc123',
      'https://hooks.slack.com/services/[Filtered]',
    ],
    [
      'underscore and dash in the secret',
      'https://hooks.slack.com/services/T0001/B0002/SLACK_SECRET-x',
      'https://hooks.slack.com/services/[Filtered]',
    ],
    [
      'a team id not starting with T',
      'https://hooks.slack.com/services/E0001/B0002/SLACKSECRET',
      'https://hooks.slack.com/services/[Filtered]',
    ],
    [
      'no team or bot segments',
      'https://hooks.slack.com/services/SLACKSECRET',
      'https://hooks.slack.com/services/[Filtered]',
    ],
    [
      'more segments',
      'https://hooks.slack.com/services/T1/B2/C3/SLACK-SECRET_x',
      'https://hooks.slack.com/services/[Filtered]',
    ],
    [
      'encoded slashes',
      'https%3A%2F%2Fhooks.slack.com%2Fservices%2FT1%2FB2%2FSLACK-SECRET',
      'https%3A%2F%2Fhooks.slack.com%2Fservices%2F[Filtered]',
    ],
  ])('%s', (_, url, scrubbed) => {
    // The whole path after `/services/` goes, and nothing after the marker is left.
    const out = scrubDoorSecrets({ url, breadcrumbs: [{ data: { url } }] });
    expect(out.url).toBe(scrubbed);
    expect(out.breadcrumbs[0]!.data.url).toBe(scrubbed);
  });
});

describe('trace headers on the server’s outbound calls', () => {
  const targets = sentryServerOptions(() => 'integration').tracePropagationTargets;
  const propagates = (url: string) => targets.some((t) => t.test(url));

  it.each([
    'https://us.i.posthog.com/e/?ip=0',
    'https://us-assets.i.posthog.com/static/array.js',
    'https://us.i.posthog.com',
  ])('none goes to PostHog: %s', (url) => {
    expect(propagates(url)).toBe(false);
  });

  it.each([
    'https://project.supabase.co/rest/v1/audits',
    'https://api.stripe.com/v1/customers',
    '/api/health',
    'https://us.i.posthog.com.evil.example/e/',
  ])('other calls keep them: %s', (url) => {
    expect(propagates(url)).toBe(true);
  });
});

// S-02: no email address or bearer token reaches Sentry. The SDK pipeline's run of the same rules is
// in __tests__/v2/account-door-sentry.test.ts.
describe('scrubDoorSecrets, an email address', () => {
  it.each([
    ['an error message', 'no account for jane.doe+tag@example.co.uk', 'no account for [Filtered]'],
    ['upper case', 'From: JANE@EXAMPLE.COM', 'From: [Filtered]'],
    ['a query, URL-encoded', '/api/x?email=jane%40example.com&y=1', '/api/x?email=[Filtered]&y=1'],
    ['two in one string', 'a@b.io to c@d.dev', '[Filtered] to [Filtered]'],
    ['in quotes', 'user "ann_o@mail.example.org" failed', 'user "[Filtered]" failed'],
  ])('%s', (_, text, scrubbed) => {
    expect(scrubDoorSecrets({ text }).text).toBe(scrubbed);
  });

  it('in each place an event holds one: message, exception, extra, breadcrumbs, request', () => {
    const event = scrubDoorSecrets({
      message: 'failed for a@example.com',
      exception: { values: [{ type: 'Error', value: 'no account for b@example.com' }] },
      extra: { error: { message: 'c@example.com' } },
      breadcrumbs: [{ message: 'sent to d@example.com' }],
      request: {
        url: 'https://crawlmouse.com/x?to=e%40example.com',
        query_string: 'to=f@example.com',
      },
    });
    expect(JSON.stringify(event)).not.toMatch(/[a-f](?:@|%40)example\.com/);
  });

  it('leaves package specs, versions and scoped names in stack frames', () => {
    for (const text of [
      'node_modules/.pnpm/inngest@3.54.2_@opentelemetry+core@2.12.0/node_modules/inngest',
      'next@15.5.29',
      '@sentry/nextjs',
      'webpack-internal:///(rsc)/./node_modules/@sentry/core/build/esm/index.js',
    ]) {
      expect(scrubDoorSecrets({ text }).text).toBe(text);
    }
  });
});

describe('scrubDoorSecrets, a bearer token in a header', () => {
  it('drops the Authorization and Proxy-Authorization headers, at any depth and in any case', () => {
    const event = scrubDoorSecrets({
      request: {
        headers: {
          authorization: 'Bearer TOKEN1',
          Authorization: 'Bearer TOKEN2',
          'proxy-authorization': 'Basic TOKEN3',
          accept: 'text/html',
        },
      },
      spans: [{ data: { 'http.request.header.authorization': 'Bearer TOKEN4' } }],
    });
    expect(JSON.stringify(event)).not.toMatch(/TOKEN\d/);
    expect(event.request.headers).toEqual({ accept: 'text/html' });
  });
});
