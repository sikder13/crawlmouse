/**
 * For screen tests (CTO note 128): whether a link or a form goes somewhere the app answers, read
 * from the app's own route files, so a target that names no page fails in a test rather than on
 * production.
 */
import { existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect } from 'vitest';

const APP = resolve(__dirname, '../../../../app');

/**
 * The route file a path is served by: each segment a folder of that name, else the one dynamic
 * `[param]` folder beside it, through any `(group)` folder; a page or a route handler at the end.
 */
export function served(path: string): boolean {
  const walk = (dir: string, parts: readonly string[]): boolean => {
    if (!existsSync(dir)) return false;
    const entries = readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory());
    const groups = entries.filter((e) => /^\(.+\)$/.test(e.name));
    if (parts.length === 0)
      return (
        ['page.tsx', 'route.ts'].some((f) => existsSync(join(dir, f))) ||
        groups.some((g) => walk(join(dir, g.name), parts))
      );
    const [head, ...rest] = parts;
    const exact = entries.find((e) => e.name === head);
    const dynamic = entries.find((e) => /^\[[^.\]]+\]$/.test(e.name));
    return (
      (exact !== undefined && walk(join(dir, exact.name), rest)) ||
      (dynamic !== undefined && walk(join(dir, dynamic.name), rest)) ||
      groups.some((g) => walk(join(dir, g.name), parts))
    );
  };
  return walk(APP, path.split('#')[0]!.split('?')[0]!.split('/').filter(Boolean));
}

/**
 * Every link on the page goes to a page the app serves, or to an anchor on the page itself; every
 * form posts or gets to a route the app serves.
 */
export function expectEveryLinkAndFormAnswers(d: Document): void {
  const hrefs = [...d.querySelectorAll('a[href]')].map((a) => a.getAttribute('href')!);
  expect(hrefs.length).toBeGreaterThan(0);
  for (const h of hrefs) {
    expect(h, 'a link that goes nowhere').not.toMatch(/^#?$/);
    if (h.startsWith('#')) {
      expect(d.getElementById(h.replace(/^#/, '')), `${h} has no target`).not.toBeNull();
      continue;
    }
    expect(h.startsWith('/'), `${h} leaves the app`).toBe(true);
    expect(served(h), `${h} names no page`).toBe(true);
  }
  for (const f of d.querySelectorAll('form')) {
    const action = f.getAttribute('action')!;
    expect(['get', 'post']).toContain(f.getAttribute('method'));
    expect(served(action), `${action} names no route`).toBe(true);
  }
}
