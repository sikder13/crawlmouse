/**
 * Where the loading boundaries of the signed-in detail pages stand (issue #733). Next wraps a
 * segment's page and its child segments in that segment's `loading.tsx`, and sends the skeleton with a
 * 200; a `notFound()` thrown inside comes after that status. So no folder above a detail layout has a
 * `loading.tsx`, a list keeps its own in a route group beside the details, and the addresses are what
 * they were.
 */
import { existsSync, readdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const APP = join(__dirname, '..', '..', 'app');
const files = (dir: string) =>
  readdirSync(join(APP, dir), { recursive: true, encoding: 'utf8' }).map((f) => join(dir, f));

/** The folders from `dir`'s parent up to `app/` itself, relative to it. */
function above(dir: string): string[] {
  const out: string[] = [];
  for (let d = dirname(join(APP, dir)); d.startsWith(APP); d = dirname(d))
    out.push(relative(APP, d));
  return out;
}
const has = (dir: string, file: string) => existsSync(join(APP, dir, file));
/** The address a page file answers: its folders without the route groups. */
const addressOf = (page: string) =>
  '/' +
  dirname(page)
    .split('/')
    .filter((s) => !/^\(.*\)$/.test(s))
    .join('/');

const DETAILS = ['alerts/[id]', 'reports/[id]', 'agency/clients/[siteId]'];

describe('a detail page is refused before any loading boundary', () => {
  it.each(DETAILS)('%s has a layout, and no folder above it has a loading.tsx', (dir) => {
    expect(has(dir, 'layout.tsx')).toBe(true);
    const parents = above(dir);
    expect(parents).toContain('');
    expect(parents.filter((d) => has(d, 'loading.tsx'))).toEqual([]);
  });

  it('the report and the client keep their own, inside their layouts', () => {
    expect(has('reports/[id]', 'loading.tsx')).toBe(true);
    expect(has('agency/clients/[siteId]', 'loading.tsx')).toBe(true);
  });

  it('an incident has none: its page answers what its layout cannot, with ?confirm= to keep', () => {
    expect(files('alerts/[id]').filter((f) => f.endsWith('loading.tsx'))).toEqual([]);
  });

  it('no route group at the app root holds one of these folders under its own loading.tsx', () => {
    const groups = readdirSync(APP).filter((name) => name.startsWith('('));
    expect(groups.length).toBeGreaterThan(0);
    for (const g of groups)
      for (const dir of ['alerts', 'reports', 'agency'])
        expect(existsSync(join(APP, g, dir)), `${g}/${dir}`).toBe(false);
  });
});

describe('the lists', () => {
  it.each(['alerts', 'reports', 'agency'])('/%s keeps its loading state beside its page', (dir) => {
    expect(has(`${dir}/(list)`, 'page.tsx')).toBe(true);
    expect(has(`${dir}/(list)`, 'loading.tsx')).toBe(true);
    // The group holds the list alone: a detail moved into it would be under that boundary again.
    expect(
      files(`${dir}/(list)`)
        .filter((f) => !/\.test\.tsx?$/.test(f))
        .sort(),
    ).toEqual([`${dir}/(list)/loading.tsx`, `${dir}/(list)/page.tsx`]);
    // The signed-in layout and the error boundary still wrap the list and the details.
    expect(has(dir, 'layout.tsx')).toBe(true);
    expect(has(dir, 'error.tsx')).toBe(true);
  });

  it('the client reports keep theirs where it was', () => {
    expect(has('agency/reports', 'loading.tsx')).toBe(true);
  });

  it('the addresses are unchanged', () => {
    const pages = ['alerts', 'reports', 'agency']
      .flatMap(files)
      .filter((f) => f.endsWith('/page.tsx'));
    expect(pages.map(addressOf).sort()).toEqual([
      '/agency',
      '/agency/clients/[siteId]',
      '/agency/clients/[siteId]/before-after',
      '/agency/reports',
      '/alerts',
      '/alerts/[id]',
      '/reports',
      '/reports/[id]',
    ]);
  });
});
