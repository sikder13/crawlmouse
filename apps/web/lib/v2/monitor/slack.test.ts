import { describe, expect, it, vi } from 'vitest';
import type { MailChange } from '../mail/templates/alert';
import { promises as dnsPromises } from 'node:dns';
import { validateUrlOrThrow } from '@crawlmouse/engine';
import {
  DnsUnavailable,
  isSlackWebhook,
  slackAlertText,
  slackEscape,
  slackIncidentText,
  slackPoster,
  slackResolver,
  SLACK_ROWS_MAX,
} from './slack';

const URL_A = 'https://hooks.slack.com/services/T0000/B0000/abcdWXYZsecret';
const CHECK = 'c0000000-0000-4000-8000-000000000006';

const change = (o: Partial<MailChange> = {}): MailChange => ({
  kind: 'opened',
  subject: 'crawler_access',
  severity: 'bad',
  summary: 'GPTBot: allowed → disallowed by robots.txt',
  where: 'robots.txt',
  pages_affected: 12,
  ua: 'GPTBot',
  grade_deltas: [],
  ...o,
});

describe('the Slack message (D5)', () => {
  const base = {
    host: 'shop.example',
    checkId: CHECK,
    checkedAt: '2026-11-13T11:00:00Z',
    zone: 'UTC',
  };

  it('is plain text we build: a line, the rows problems first, and the check’s page', () => {
    const text = slackAlertText({
      ...base,
      changes: [
        change({
          kind: 'changed',
          subject: 'content',
          severity: null,
          ua: null,
          summary: 'copy edited',
        }),
        change(),
      ],
    });
    expect(text.split('\n')).toEqual([
      'Crawlmouse: 2 changes on shop.example at the check that finished Fri 13 Nov 11:00 UTC',
      '• Problem: GPTBot: allowed → disallowed by robots.txt (in robots.txt · 12 pages)',
      '• Changed: copy edited (in robots.txt · 12 pages)',
      `Open the check: https://crawlmouse.com/audit/${CHECK}`,
    ]);
  });

  it('escapes Slack’s markup in every outside string, so a page cannot mention a channel or make a link', () => {
    const text = slackAlertText({
      ...base,
      host: 'x<!channel>.example',
      changes: [
        change({ summary: '<!channel> <https://evil.example|click> & co', where: '<@U1>' }),
      ],
    });
    expect(text).not.toMatch(/<[!@h]/);
    expect(text).toContain('&lt;!channel&gt;');
    expect(text).toContain('&amp; co');
    expect(slackEscape('a<b>&c')).toBe('a&lt;b&gt;&amp;c');
  });

  it('lists the first rows and counts the rest', () => {
    const text = slackAlertText({
      ...base,
      changes: Array.from({ length: SLACK_ROWS_MAX + 2 }, () => change()),
    });
    expect(text.split('\n').filter((l) => l.startsWith('• '))).toHaveLength(SLACK_ROWS_MAX);
    expect(text).toContain('And 2 more.');
  });
});

describe('an incident’s message (issue #697)', () => {
  const page = 'https://crawlmouse.com/alerts/d0000000-0000-4000-8000-000000000001';
  const hostile = '<!channel> <https://evil.example|your site> & co\r\n• Open: x';
  const input = {
    host: 'x<!here>.example',
    parts: {
      what_changed: hostile,
      where: '/',
      likely_cause: 'A rule',
      next_step: 'Remove it',
      what_tested: 'robots.txt',
    },
    source: null,
    openedAt: '2026-11-13T11:00:00Z',
    recoveredAt: null,
    zone: 'UTC',
    links: {
      page,
      acknowledge: `${page}?confirm=acknowledge`,
      intended: `${page}?confirm=intended`,
    },
  };

  it('is a line for each part, with the site’s words escaped and on one line', () => {
    const lines = slackIncidentText(input).split('\n');
    expect(lines).toEqual([
      'Crawlmouse: Urgent on x&lt;!here&gt;.example',
      'A second read confirmed this on Fri 13 Nov at 11:00 UTC.',
      'What happened, in five parts',
      '• What changed: &lt;!channel&gt; &lt;https://evil.example|your site&gt; &amp; co • Open: x',
      '• Where: /',
      '• Likely cause: A rule',
      '• One next step: Remove it',
      '• What we tested: robots.txt',
      `Open the incident: ${page}`,
      `I’m on it: ${page}?confirm=acknowledge`,
      `This is intended: ${page}?confirm=intended`,
    ]);
  });

  it('says how long it lasted once it ended, and asks for nothing', () => {
    const text = slackIncidentText({ ...input, recoveredAt: '2026-11-13T14:12:00Z' });
    expect(text).toContain('It lasted 3 h 12 min, from');
    expect(text).not.toContain('confirm=');
  });
});

describe('the POST', () => {
  const ok = () => new Response('ok', { status: 200 });

  it('accepts only the stored form on Slack’s host', () => {
    expect(isSlackWebhook(URL_A)).toBe(true);
    for (const bad of [
      URL_A.replace('https', 'http'),
      'https://hooks.slack.com.evil.example/services/T/B/x',
      `${URL_A}?x=1`,
      'https://hooks.slack.com:8443/services/T/B/x',
      'https://hooks.slack.com/other/T/B/x',
      `https://hooks.slack.com/services/${'a'.repeat(600)}`,
    ]) {
      expect(isSlackWebhook(bad)).toBe(false);
    }
  });

  it('posts JSON with previews off, follows no redirect, and answers ok on 2xx', async () => {
    const fetchMock = vi.fn(async () => ok());
    const post = slackPoster({ fetch: fetchMock as never, validate: async () => undefined });
    expect(await post(URL_A, 'hello')).toEqual({ ok: true });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(URL_A);
    expect(init.method).toBe('POST');
    expect(init.redirect).toBe('manual');
    expect(JSON.parse(init.body as string)).toEqual({
      text: 'hello',
      unfurl_links: false,
      unfurl_media: false,
    });
  });

  it('refuses a URL the SSRF guard refuses, or that is not Slack’s, without a request', async () => {
    const fetchMock = vi.fn(async () => ok());
    const refused = slackPoster({
      fetch: fetchMock as never,
      validate: async () => {
        throw new Error(`blocked ${URL_A}`);
      },
    });
    expect(await refused(URL_A, 't')).toEqual({
      ok: false,
      code: 'slack_url_refused',
      retryable: false,
    });
    const post = slackPoster({ fetch: fetchMock as never, validate: async () => undefined });
    expect(await post('https://evil.example/services/x', 't')).toMatchObject({
      code: 'slack_url_refused',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('answers failures as codes that never carry the URL', async () => {
    const cases: [() => Promise<Response>, object][] = [
      [async () => new Response('', { status: 500 }), { code: 'slack_500', retryable: true }],
      [async () => new Response('', { status: 429 }), { code: 'slack_429', retryable: true }],
      [async () => new Response('', { status: 404 }), { code: 'slack_404', retryable: false }],
      [
        async () => new Response('', { status: 302, headers: { location: 'http://10.0.0.1/' } }),
        { code: 'slack_302', retryable: false },
      ],
      [
        async () => {
          throw new TypeError(`fetch failed ${URL_A}`);
        },
        { code: 'network', retryable: true },
      ],
    ];
    for (const [answer, want] of cases) {
      const out = await slackPoster({ fetch: answer as never, validate: async () => undefined })(
        URL_A,
        't',
      );
      expect(out).toMatchObject({ ok: false, ...want });
      expect(JSON.stringify(out)).not.toContain('hooks.slack.com');
    }
  });

  it('answers a lookup that failed for the moment as retryable, without a request (review r1 N5)', async () => {
    const fetchMock = vi.fn(async () => new Response('', { status: 200 }));
    const lookupFailed = slackResolver(async () => {
      throw Object.assign(new Error('getaddrinfo EAI_AGAIN hooks.slack.com'), {
        code: 'EAI_AGAIN',
      });
    });
    // The guard production runs, over a lookup that fails: the poster's default wiring.
    const post = slackPoster({
      fetch: fetchMock as never,
      validate: (url) => validateUrlOrThrow(url, { resolver: lookupFailed }),
    });
    const out = await post(URL_A, 't');
    expect(out).toEqual({ ok: false, code: 'slack_dns', retryable: true });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('still refuses, for good, an answer the guard refuses (a private address)', async () => {
    const fetchMock = vi.fn(async () => new Response('', { status: 200 }));
    const post = slackPoster({
      fetch: fetchMock as never,
      validate: (url) =>
        validateUrlOrThrow(url, { resolver: slackResolver(async () => [{ address: '10.0.0.7' }]) }),
    });
    expect(await post(URL_A, 't')).toEqual({
      ok: false,
      code: 'slack_url_refused',
      retryable: false,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('turns a failed lookup into DnsUnavailable, and an answer into its addresses', async () => {
    await expect(
      slackResolver(async () => {
        throw new Error('ENOTFOUND');
      })('hooks.slack.com'),
    ).rejects.toBeInstanceOf(DnsUnavailable);
    await expect(slackResolver(async () => [])('hooks.slack.com')).rejects.toBeInstanceOf(
      DnsUnavailable,
    );
    expect(
      await slackResolver(async () => [{ address: '3.1.1.1' }, { address: '3.1.1.2' }])('h'),
    ).toEqual(['3.1.1.1', '3.1.1.2']);
  });

  it('production’s poster uses that resolver: a failed lookup is retried, and nothing is sent', async () => {
    const lookup = vi
      .spyOn(dnsPromises, 'lookup')
      .mockRejectedValue(Object.assign(new Error('getaddrinfo EAI_AGAIN'), { code: 'EAI_AGAIN' }));
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    try {
      expect(await slackPoster()(URL_A, 't')).toEqual({
        ok: false,
        code: 'slack_dns',
        retryable: true,
      });
      expect(lookup).toHaveBeenCalledWith('hooks.slack.com', { all: true });
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      lookup.mockRestore();
      fetchSpy.mockRestore();
    }
  });
});
