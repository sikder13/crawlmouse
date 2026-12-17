import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { sentryRuntimeOptions } from './sentry-runtime';

const WEB = resolve(__dirname, '..');

describe('sentryRuntimeOptions: the release and environment tags (S-02)', () => {
  it('a Vercel preview reports as preview, under its commit', () => {
    expect(
      sentryRuntimeOptions({
        SENTRY_DSN: 'https://k@o1.ingest.sentry.io/2',
        VERCEL_ENV: 'preview',
        NODE_ENV: 'production',
        VERCEL_GIT_COMMIT_SHA: 'abc1234',
      }),
    ).toEqual({
      dsn: 'https://k@o1.ingest.sentry.io/2',
      environment: 'preview',
      release: 'abc1234',
    });
  });

  it('production reports as production', () => {
    expect(
      sentryRuntimeOptions({ VERCEL_ENV: 'production', NODE_ENV: 'production' }).environment,
    ).toBe('production');
  });

  it('SENTRY_ENVIRONMENT and SENTRY_RELEASE win over what Vercel sets', () => {
    expect(
      sentryRuntimeOptions({
        SENTRY_ENVIRONMENT: 'staging',
        SENTRY_RELEASE: 'crawlmouse@1.2.3',
        VERCEL_ENV: 'preview',
        VERCEL_GIT_COMMIT_SHA: 'abc1234',
      }),
    ).toMatchObject({ environment: 'staging', release: 'crawlmouse@1.2.3' });
  });

  it('off Vercel: NODE_ENV, and no release of our own', () => {
    expect(sentryRuntimeOptions({ NODE_ENV: 'development' })).toEqual({
      dsn: undefined,
      environment: 'development',
      release: undefined,
    });
  });

  it('an empty value counts as unset', () => {
    expect(
      sentryRuntimeOptions({ SENTRY_ENVIRONMENT: ' ', VERCEL_ENV: '', NODE_ENV: 'test' })
        .environment,
    ).toBe('test');
  });

  it('the server DSN falls back to the public one', () => {
    expect(
      sentryRuntimeOptions({ NEXT_PUBLIC_SENTRY_DSN: 'https://p@o1.ingest.sentry.io/2' }).dsn,
    ).toBe('https://p@o1.ingest.sentry.io/2');
    expect(
      sentryRuntimeOptions({
        SENTRY_DSN: 'https://s@o1.ingest.sentry.io/2',
        NEXT_PUBLIC_SENTRY_DSN: 'https://p@o1.ingest.sentry.io/2',
      }).dsn,
    ).toBe('https://s@o1.ingest.sentry.io/2');
  });
});

/** Comments stripped, so a doc comment cannot satisfy a code-shape assertion. */
const code = (file: string) =>
  readFileSync(resolve(WEB, file), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '');

describe('the server bootstrap uses them', () => {
  it('sentry.server.config.ts spreads sentryRuntimeOptions() and still the scrubber options', () => {
    const src = code('sentry.server.config.ts');
    expect(src).toMatch(/\.\.\.sentryRuntimeOptions\(\)/);
    expect(src).toMatch(/\.\.\.sentryServerOptions\(Sentry\.requestDataIntegration\)/);
    // The scrubber's spread comes last, so nothing before it can replace beforeSend.
    expect(src.indexOf('sentryServerOptions(')).toBeGreaterThan(
      src.indexOf('sentryRuntimeOptions('),
    );
  });

  it('instrumentation.ts reports a request error and waits for it to leave', () => {
    const src = code('instrumentation.ts');
    expect(src).toMatch(/export\s+async\s+function\s+onRequestError/);
    const body = src.split('function onRequestError')[1] ?? '';
    expect(body).toMatch(/Sentry\.captureRequestError\(\.\.\.args\)/);
    expect(body).toMatch(/await\s+Sentry\.flush\(REQUEST_ERROR_FLUSH_MS\)/);
  });
});
