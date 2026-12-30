import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import config from '../next.config.mjs';

// The packages `next build` leaves out of the server bundles and Node loads at run time. Next keeps
// a listed package external only when it resolves to the same file from this app as from the file
// that imports it (next 15.5 dist/build/handle-externals.js), and the deployed function can load it
// only from this app's node_modules. The client side is client-import-graph.test.ts.

const WEB = resolve(__dirname, '..');
const INNGEST = resolve(WEB, '../../inngest');

/** Listed before S-755: the crawler and the browsers it can drive. */
const CRAWLER = [
  'crawlee',
  '@crawlee/basic',
  '@crawlee/cheerio',
  '@crawlee/browser',
  '@crawlee/browser-pool',
  '@crawlee/puppeteer',
  '@crawlee/playwright',
  '@crawlee/core',
  '@crawlee/http',
  'puppeteer',
  'puppeteer-core',
  'playwright',
];
/** Added by S-755 to keep them out of the compile. */
const HEAVY = ['@pdf-lib/fontkit', 'inngest', 'jszip', 'pdf-lib', 'stripe', 'svix'];

const { serverExternalPackages = [], transpilePackages = [] } = config as {
  serverExternalPackages?: string[];
  transpilePackages?: string[];
};

const dependencies = (dir: string) =>
  (
    JSON.parse(readFileSync(resolve(dir, 'package.json'), 'utf8')) as {
      dependencies: Record<string, string>;
    }
  ).dependencies;

describe('server external packages', () => {
  it.each([...CRAWLER, ...HEAVY])('%s is external in the exported config', (name) => {
    expect(serverExternalPackages).toContain(name);
  });

  it.each(HEAVY)('%s is a runtime dependency of this app and is installed in it', (name) => {
    expect(dependencies(WEB)).toHaveProperty([name]);
    expect(existsSync(resolve(WEB, 'node_modules', name, 'package.json'))).toBe(true);
  });

  it('those the inngest folder also imports are the same installed copy there', () => {
    const shared = HEAVY.filter((name) => name in dependencies(INNGEST));
    expect(shared).toEqual(['inngest', 'stripe']);
    for (const name of shared) {
      expect(realpathSync(resolve(INNGEST, 'node_modules', name))).toBe(
        realpathSync(resolve(WEB, 'node_modules', name)),
      );
    }
  });

  it('the engine is transpiled, not external: its entry points are TypeScript source', () => {
    const engine = JSON.parse(
      readFileSync(resolve(WEB, 'node_modules/@crawlmouse/engine/package.json'), 'utf8'),
    ) as { exports: Record<string, { import: string }> };
    for (const entry of Object.values(engine.exports)) expect(entry.import).toMatch(/\.ts$/);
    expect(transpilePackages).toContain('@crawlmouse/engine');
  });

  it('no package is in both lists, which Next refuses', () => {
    expect(serverExternalPackages.filter((name) => transpilePackages.includes(name))).toEqual([]);
  });
});
