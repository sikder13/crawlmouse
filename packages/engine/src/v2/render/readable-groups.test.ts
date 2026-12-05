import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { templateKeyFor } from '../../analysis/template-key.js';
import { READABLE_GROUP_MIN_SIBLINGS, readableGroups } from './readable-groups.js';

const SITE = 'https://site.example';
const at = (path: string) => ({
  url: `${SITE}${path}`,
  template_key: templateKeyFor(`${SITE}${path}`),
});
const groupsOf = (paths: readonly string[]) =>
  Object.fromEntries(
    [...readableGroups(paths.map(at)).entries()].map(([u, k]) => [u.slice(SITE.length) || '/', k]),
  );

describe('the Readable grouping (readable-design.md §2.1)', () => {
  it('pins the sibling count at 5', () => {
    expect(READABLE_GROUP_MIN_SIBLINGS).toBe(5);
  });

  it('keeps a key that ends in a placeholder, however many siblings it has', () => {
    const posts = ['/blog/first-post', '/blog/second-post', '/blog/third-post'];
    const g = groupsOf([...posts, '/blog/a', '/blog/b', '/blog/c']);
    for (const p of posts) expect(g[p]).toBe('/blog/{slug}');
  });

  it('joins a literal last segment to its siblings when its parent has 5 graded children', () => {
    const g = groupsOf([
      '/plugins/akismet',
      '/plugins/jetpack',
      '/plugins/yoast',
      '/plugins/woo',
      '/plugins/forms',
    ]);
    expect(new Set(Object.values(g))).toEqual(new Set(['/plugins/{page}']));
  });

  it('counts the placeholder-keyed children of the parent towards the 5', () => {
    const g = groupsOf([
      '/blog/a',
      '/blog/b',
      '/blog/one-post',
      '/blog/two-post',
      '/blog/three-post',
    ]);
    expect(g['/blog/a']).toBe('/blog/{page}');
    expect(g['/blog/b']).toBe('/blog/{page}');
    expect(g['/blog/one-post']).toBe('/blog/{slug}');
  });

  it('groups top-level pages under / when / has 5 children, and keeps the home page', () => {
    const g = groupsOf(['/', '/alpha', '/beta', '/gamma', '/delta', '/epsilon']);
    expect(g['/']).toBe('/');
    for (const p of ['/alpha', '/beta', '/gamma', '/delta', '/epsilon'])
      expect(g[p]).toBe('/{page}');
  });

  it('keeps the key of a page whose parent has 4 graded children', () => {
    const g = groupsOf(['/alpha', '/beta', '/gamma', '/delta']);
    expect(g).toEqual({
      '/alpha': '/alpha',
      '/beta': '/beta',
      '/gamma': '/gamma',
      '/delta': '/delta',
    });
  });

  it('counts each URL once', () => {
    const pages = ['/alpha', '/beta', '/gamma', '/delta'].map(at);
    expect(readableGroups([...pages, pages[0]!]).get(`${SITE}/alpha`)).toBe('/alpha');
  });

  it('reads the parent from the path, not the query or a trailing slash', () => {
    const g = groupsOf(['/x/a/', '/x/b?p=1', '/x/c', '/x/d', '/x/e/']);
    expect(new Set(Object.values(g))).toEqual(new Set(['/x/{page}']));
  });

  it('is a pure function of the page set: any order gives the same map (property)', () => {
    const segment = fc.constantFrom('a', 'b', 'c', 'docs', 'blog', 'my-long-post', '2024', 'x1');
    const path = fc.array(segment, { minLength: 0, maxLength: 4 }).map((s) => `/${s.join('/')}`);
    fc.assert(
      fc.property(
        fc.uniqueArray(path, { maxLength: 40 }),
        fc.infiniteStream(fc.nat()),
        (paths, seeds) => {
          const pages = paths.map(at);
          const shuffled = [...pages]
            .map((p) => [seeds.next().value as number, p] as const)
            .sort((a, b) => a[0] - b[0])
            .map(([, p]) => p);
          const a = readableGroups(pages);
          const b = readableGroups(shuffled);
          expect([...b.entries()].sort()).toEqual([...a.entries()].sort());
          // every page is grouped, and a group is either its own key or a parent's `/{page}`
          expect(a.size).toBe(pages.length);
          for (const p of pages) {
            const k = a.get(p.url)!;
            expect(k === p.template_key || k.endsWith('/{page}')).toBe(true);
          }
        },
      ),
      { numRuns: 300 },
    );
  });
});
