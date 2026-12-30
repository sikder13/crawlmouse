import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defaultConfig } from 'next/dist/server/config-shared';
import { afterEach, describe, expect, it, vi } from 'vitest';

// The two build-memory settings of S-656. Vercel's build machine has 8 GB and a preview build ran
// out of it. Webpack's memory optimizations are on for every build; source maps are left out of
// Vercel previews only, which have no token to upload them with. S-755 adds a third: two workers
// for page data and static pages, on every build.

interface LoadedConfig {
  default: { experimental: Record<string, unknown> };
  sentryBuildOptions: { sourcemaps: Record<string, unknown> };
}

// The config reads process.env when it is evaluated, so each case evaluates it afresh.
async function loadConfig(env: Record<string, string | undefined>): Promise<LoadedConfig> {
  vi.resetModules();
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  return (await import('../next.config.mjs')) as unknown as LoadedConfig;
}

afterEach(() => vi.unstubAllEnvs());

describe('webpack memory optimizations', () => {
  it.each([undefined, 'preview', 'production', 'development'])(
    'are on in the exported config, next to the build worker (VERCEL_ENV=%s)',
    async (VERCEL_ENV) => {
      const { experimental } = (await loadConfig({ VERCEL_ENV })).default;
      expect(experimental.webpackMemoryOptimizations).toBe(true);
      expect(experimental.webpackBuildWorker).toBe(true);
    },
  );
});

describe('build workers', () => {
  it.each([undefined, 'preview', 'production', 'development'])(
    'are two in the exported config (VERCEL_ENV=%s)',
    async (VERCEL_ENV) => {
      const { experimental } = (await loadConfig({ VERCEL_ENV })).default;
      expect(experimental.cpus).toBe(2);
    },
  );

  it('are set by a key the installed Next.js has a default for', () => {
    expect(defaultConfig.experimental).toHaveProperty('cpus', expect.any(Number));
  });
});

describe('Sentry source maps', () => {
  it('are not generated on a Vercel preview build', async () => {
    const { sentryBuildOptions } = await loadConfig({ VERCEL: '1', VERCEL_ENV: 'preview' });
    expect(sentryBuildOptions.sourcemaps).toEqual({ disable: true });
  });

  it.each([
    ['Vercel production', { VERCEL: '1', VERCEL_ENV: 'production' }],
    ['Vercel development', { VERCEL: '1', VERCEL_ENV: 'development' }],
    ['Vercel with no environment name', { VERCEL: '1', VERCEL_ENV: undefined }],
    ['CI', { CI: 'true', VERCEL: undefined, VERCEL_ENV: undefined }],
    ['a local build', { CI: undefined, VERCEL: undefined, VERCEL_ENV: undefined }],
    ['an empty value', { VERCEL_ENV: '' }],
    ['another spelling', { VERCEL_ENV: 'Preview' }],
  ])('keep their settings exactly for %s', async (_, env) => {
    const { sentryBuildOptions } = await loadConfig(env);
    // toStrictEqual: a `disable` key fails here whatever its value.
    expect(sentryBuildOptions.sourcemaps).toStrictEqual({ deleteSourcemapsAfterUpload: true });
  });

  it('turbo hands VERCEL_ENV to the build, which strict mode would otherwise leave out', () => {
    const turbo = JSON.parse(readFileSync(resolve(__dirname, '../../../turbo.json'), 'utf8')) as {
      tasks: { build: { env: string[] } };
    };
    expect(turbo.tasks.build.env).toContain('VERCEL_ENV');
  });
});
