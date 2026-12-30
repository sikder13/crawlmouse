/**
 * S-653: a page that failed while the server rendered it is one Sentry event, tagged with its route
 * and the reference the error page shows. The second part runs the real SDK with the app's own
 * server options, through both of its captures, and reads what reaches the transport.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import type * as SentryModule from '@sentry/nextjs';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sentryServerOptions } from './auth/sentry-scrub';
import { tagServerRenderError } from './server-render-report';

const EVENT = '4f0b6c1d2e3a4b5c6d7e8f9a0b1c2d3e';
const ROUTE = '/agency/clients/[siteId]/before-after';
const SITE = '0b0e7a52-5f0b-4b53-9c0e-0d4a3a1f2c11';
const PATH = `/agency/clients/${SITE}/before-after?page=2&q=QUERYCANARY`;
const REQUEST_ERROR = { type: 'auto.function.nextjs.on_request_error' };

const requestError = (route_type: string) => ({
  event_id: EVENT,
  contexts: { nextjs: { router_path: ROUTE, route_type, request_path: PATH } },
});

describe('tagServerRenderError', () => {
  it('a failed render: the signal, the route pattern and the digest', () => {
    const error = Object.assign(new Error('boom'), { digest: '2384917703' });
    const got = tagServerRenderError(
      { ...requestError('render'), tags: { kept: 'yes' } },
      { originalException: error, mechanism: REQUEST_ERROR },
    );
    expect(got.tags).toEqual({
      kept: 'yes',
      signal: 'server-render-failed',
      route: ROUTE,
      digest: '2384917703',
    });
    expect(error.digest).toBe('2384917703');
  });

  it.each(['route', 'action', 'middleware'])('a %s error is left as it was', (type) => {
    const event = requestError(type);
    const error = new Error('boom');
    const got = tagServerRenderError(event, { originalException: error, mechanism: REQUEST_ERROR });
    expect(got).toBe(event);
    expect(got).toEqual(requestError(type));
    expect(error).not.toHaveProperty('digest');
  });

  it('an event with no mechanism, or another one, is left as it was', () => {
    for (const mechanism of [undefined, { type: 'auto.function.nextjs.route_handler' }]) {
      const event = { event_id: EVENT, transaction: 'GET /api/sites' };
      const error = new Error('boom');
      expect(tagServerRenderError(event, { originalException: error, mechanism })).toEqual({
        event_id: EVENT,
        transaction: 'GET /api/sites',
      });
      expect(error).not.toHaveProperty('digest');
    }
  });

  it('the page wrapper’s capture, before Next has given a digest: the event’s id becomes it', () => {
    const error: Error & { digest?: string } = new Error('boom');
    const got = tagServerRenderError(
      { event_id: EVENT, transaction: 'Page Server Component (/(account)/settings)' },
      { originalException: error, mechanism: { type: 'auto.function.nextjs.server_component' } },
    );
    expect(got).toMatchObject({
      tags: { signal: 'server-render-failed', route: '/settings', digest: EVENT },
    });
    expect(error.digest).toBe(EVENT);
  });

  it('a thrown string or a frozen error is tagged without a digest, and nothing throws', () => {
    for (const originalException of ['words', Object.freeze(new Error('boom')), undefined]) {
      const got = tagServerRenderError(
        { event_id: EVENT, transaction: 'Layout.generateMetadata (/)' },
        { originalException, mechanism: { type: 'auto.function.nextjs.generation_function' } },
      );
      expect(got).toMatchObject({ tags: { signal: 'server-render-failed', route: '/' } });
      expect(got).not.toHaveProperty('tags.digest');
    }
  });
});

type SentryEvent = {
  event_id: string;
  tags?: Record<string, string>;
  exception?: { values: { value: string }[] };
};

describe('through the SDK, with the app’s server options', () => {
  const sent: SentryEvent[] = [];
  let Sentry: typeof SentryModule;
  beforeAll(() => {
    Sentry = createRequire(import.meta.url)('@sentry/nextjs') as typeof SentryModule;
    Sentry.init({
      dsn: 'https://public@o0.ingest.sentry.io/0',
      ...sentryServerOptions(Sentry.requestDataIntegration),
      transport: () => ({
        send: async (envelope: readonly unknown[]) => {
          for (const [header, body] of envelope[1] as [{ type: string }, SentryEvent][])
            if (header.type === 'event') sent.push(body);
          return {};
        },
        flush: async () => true,
      }),
    });
    Sentry.getClient()!.addEventProcessor(tagServerRenderError);
  });
  beforeEach(() => void (sent.length = 0));

  const request = {
    path: PATH,
    method: 'GET',
    headers: {
      cookie: 'sb-abc-auth-token=SESSIONCANARY',
      authorization: 'Bearer BEARERCANARY',
      referer: 'https://crawlmouse.com/agency?q=REFERERCANARY',
    },
  };
  const failure = () =>
    new Error('no account for emailcanary@example.com') as Error & { digest?: string };
  /** What Next does with an error a server component threw. */
  const nextReports = (error: Error & { digest?: string }) => {
    error.digest ??= '2384917703';
    Sentry.captureRequestError(error, request, {
      routerKind: 'App Router',
      routePath: ROUTE,
      routeType: 'render',
    });
  };
  /** Nothing private in the event. Stack frames are left out: they quote this file's own source. */
  const clean = () => {
    const text = JSON.stringify(sent, (key, value) => (key === 'stacktrace' ? undefined : value));
    expect(text).toContain('server-render-failed');
    expect(text).not.toMatch(/canary/i);
  };

  it('a component inside the page: one event, under the digest Next gave it', async () => {
    const error = failure();
    nextReports(error);
    await Sentry.flush(2000);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.tags).toMatchObject({
      signal: 'server-render-failed',
      route: ROUTE,
      digest: '2384917703',
    });
    expect(sent[0]!.exception!.values[0]!.value).toBe('no account for [Filtered]');
    clean();
  });

  // The event is built while Next handles the error, so either may be first to give the digest.
  it.each([
    ['Next’s handler first', false],
    ['the event first', true],
  ])('the page itself, seen by both captures, %s: one event', async (_order, eventFirst) => {
    const error = failure();
    const Page = Sentry.wrapServerComponentWithSentry(
      async () => {
        throw error;
      },
      { componentRoute: ROUTE, componentType: 'Page', headers: new Headers(request.headers) },
    );
    await expect(Page()).rejects.toBe(error);
    if (eventFirst) await Sentry.flush(2000);
    nextReports(error);
    await Sentry.flush(2000);
    expect(sent).toHaveLength(1);
    expect(error.digest).toBe(eventFirst ? sent[0]!.event_id : '2384917703');
    expect(sent[0]!.tags).toMatchObject({
      signal: 'server-render-failed',
      route: ROUTE,
      digest: error.digest,
    });
    clean();
  });

  it('a route handler’s error is sent as before, without the render’s tags', async () => {
    Sentry.captureRequestError(failure(), request, {
      routerKind: 'App Router',
      routePath: '/api/sites/[id]',
      routeType: 'route',
    });
    await Sentry.flush(2000);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.tags ?? {}).not.toHaveProperty('signal');
  });
});

describe('the server bootstrap uses it', () => {
  it('sentry.server.config.ts adds it to the client, after init', () => {
    const src = readFileSync(resolve(__dirname, '../sentry.server.config.ts'), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*$/gm, '');
    const added = src.search(/Sentry\.getClient\(\)\?\.addEventProcessor\(tagServerRenderError\)/);
    expect(added).toBeGreaterThan(src.indexOf('Sentry.init('));
    expect(src.indexOf('Sentry.init(')).toBeGreaterThan(-1);
  });
});
