import { describe, expect, it } from 'vitest';
import { INITIAL_STATE, reduce, stateAt } from '../progress';
import { recording } from '../recordings';
import { runLayoutInput, runScene } from './run-map';
import { runKey } from './running';

const events = (...es: Parameters<typeof reduce>[1][]) => es.reduce(reduce, INITIAL_STATE);
const fetched = (at_ms: number, url: string, status = 200) =>
  ({
    type: 'page_fetched',
    at_ms,
    url,
    identity: 'browser',
    purpose: 'crawl',
    status,
    ms: 50,
    links: 1,
  }) as const;
const linked = (at_ms: number, url: string, from: string, via: 'link' | 'javascript' = 'link') =>
  ({ type: 'page_linked', at_ms, url, from, via }) as const;
const start = [
  { type: 'stage', at_ms: 0, phase: 'robots_and_sitemap', state: 'now' },
  { type: 'stage', at_ms: 1, phase: 'robots_and_sitemap', state: 'done' },
  { type: 'stage', at_ms: 1, phase: 'homepage', state: 'now' },
] as const;

describe('the running map’s pages', () => {
  it('holds every page the check knows of at 0:47: each read page, then each found and not read', () => {
    const s = stateAt(recording('bad-site').events, 47_000);
    const map = runLayoutInput(s);
    const found = new Set(Object.keys(s.first_links));
    for (const n of s.nodes) found.delete(n.url);
    expect(map.read.size).toBe(s.nodes.length);
    expect(map.input.length).toBe(s.nodes.length + found.size);
    expect(found.size).toBeGreaterThan(0);
    // Read pages first, in the order read; then the found ones.
    expect(map.input.slice(0, s.nodes.length).map((n) => n.id)).toEqual(s.nodes.map((n) => n.url));
    expect(new Set(map.input.slice(s.nodes.length).map((n) => n.id))).toEqual(found);
  });

  it('hangs a found page beside the page its link is on, and a read page no link reaches in the band', () => {
    const s = events(
      ...start,
      fetched(10, 'https://example.test/'),
      linked(10, 'https://example.test/a', 'https://example.test/'),
      linked(11, 'https://example.test/b', 'https://example.test/', 'javascript'),
      fetched(12, 'https://example.test/sitemap-only'),
    );
    const { input } = runLayoutInput(s);
    const by = Object.fromEntries(input.map((n) => [n.id, n]));
    expect(by['https://example.test/']).toMatchObject({ parent: null, depth: 0 });
    expect(by['https://example.test/a']).toMatchObject({
      parent: 'https://example.test/',
      depth: 1,
    });
    expect(by['https://example.test/b']).toMatchObject({ depth: 1, via: 'javascript' });
    expect(by['https://example.test/sitemap-only']).toMatchObject({ parent: null, depth: null });
  });
});

describe('what the map paints', () => {
  const s = events(
    ...start,
    fetched(10, 'https://example.test/'),
    linked(10, 'https://example.test/a', 'https://example.test/'),
    linked(10, 'https://example.test/gone', 'https://example.test/'),
    fetched(12, 'https://example.test/sitemap-only'),
    fetched(13, 'https://example.test/gone', 404),
  );
  const map = runLayoutInput(s);
  const p = (x: number) => ({ x, y: x });

  it('paints only the pages with a position, so its count is the pages it shows', () => {
    const scene = runScene(map, { 'https://example.test/': p(1), 'https://example.test/a': p(2) });
    expect(scene.nodes.map((n) => n.id)).toEqual([
      'https://example.test/',
      'https://example.test/a',
    ]);
    expect(scene.edges).toHaveLength(1);
  });

  it('draws each page as what the check knows of it: read, found, read with no link, or an error', () => {
    const all = Object.fromEntries(map.input.map((n, i) => [n.id, p(i)]));
    const looks = Object.fromEntries(runScene(map, all).nodes.map((n) => [n.id, n.look]));
    expect(looks).toEqual({
      'https://example.test/': 'read',
      'https://example.test/a': 'hollow',
      'https://example.test/gone': 'error',
      'https://example.test/sitemap-only': 'no_link',
    });
    expect(runScene(map, all).nodes.find((n) => n.id === 'https://example.test/')?.tier).toBe(0);
  });

  it('reads no prototype key as a position', () => {
    const scene = runScene(
      {
        input: [{ id: '__proto__', parent: null, depth: 0, kind: 'page', via: null }],
        read: new Set(),
        errors: new Set(),
      },
      {},
    );
    expect(scene.nodes).toEqual([]);
  });
});

describe('the key and the map', () => {
  it('name the same things, for every recording at every five seconds', () => {
    const names = ['bad-site', 'clean-site', 'clean-site-rerun', 'challenged-site'] as const;
    let compared = 0;
    for (const name of names) {
      const es = recording(name).events;
      const end = es[es.length - 1]!.at_ms;
      for (let t = 0; t <= end + 5000; t += 5000) {
        const s = stateAt(es, t);
        const map = runLayoutInput(s);
        const all = Object.fromEntries(map.input.map((n, i) => [n.id, { x: i, y: i }]));
        const scene = runScene(map, all);
        const looks = new Set(scene.nodes.map((n) => n.look));
        const drawn = new Set<string>();
        if (scene.nodes.some((n) => n.look !== 'hollow')) drawn.add('read');
        if (looks.has('hollow')) drawn.add('found');
        if (scene.edges.length > 0) drawn.add('linked');
        if (scene.edges.some((e) => e.javascript)) drawn.add('javascript');
        if (looks.has('no_link')) drawn.add('no_link');
        if (looks.has('error')) drawn.add('error');
        expect(new Set(runKey(s)), `${name} at ${t}`).toEqual(drawn);
        compared++;
      }
    }
    expect(compared).toBeGreaterThan(60);
  });

  it('agree where a read page hangs from a page no link reaches (the key once named it a linked page)', () => {
    const s = events(
      ...start,
      fetched(10, 'https://example.test/'),
      linked(11, 'https://example.test/x', 'https://example.test/nowhere'),
      fetched(12, 'https://example.test/x'),
    );
    const map = runLayoutInput(s);
    const all = Object.fromEntries(map.input.map((n, i) => [n.id, { x: i, y: i }]));
    const looks = runScene(map, all).nodes.map((n) => n.look);
    expect(looks).toContain('no_link');
    expect(runKey(s)).toContain('no_link');
  });
});
