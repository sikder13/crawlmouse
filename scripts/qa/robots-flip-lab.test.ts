import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isAllowedByRobots, parseRobotsTxt } from '@crawlmouse/engine/worker';
import handler, {
  answer,
  HOST,
  // @ts-expect-error a plain .mjs served by Vercel as it is, with no declaration file
} from '../../fixtures/qa-lab/api/robots-flip.mjs';
import { diffRobots } from '../../apps/web/lib/v2/monitor/robots-hourly';

const at = (h: number, m = 0, s = 0) => Date.UTC(2026, 11, 29, h, m, s);
const get = (path: unknown, now = at(0), host = 'robots-flip.lab.crawlmouse.com') =>
  answer({ host, path, now }) as { status: number; type: string; body: string };

afterEach(() => vi.useRealTimers());

describe('robots-flip lab', () => {
  it('blocks only OAI-SearchBot in odd UTC hours and allows it in even ones', () => {
    expect(HOST).toBe('robots-flip.lab.crawlmouse.com');
    for (let h = 0; h < 48; h++) {
      for (const now of [at(h), at(h, 37), at(h, 59, 59)]) {
        const out = get('/robots.txt', now);
        expect(out.status).toBe(200);
        expect(out.type).toContain('text/plain');
        const robots = parseRobotsTxt(out.body);
        expect(isAllowedByRobots(robots, 'OAI-SearchBot', '/'), new Date(now).toISOString()).toBe(
          h % 2 === 0,
        );
        for (const ua of ['CrawlmouseBot', 'GPTBot', 'Googlebot'])
          expect(isAllowedByRobots(robots, ua, '/')).toBe(true);
      }
    }
  });

  it('gives the hourly monitor a change for OAI-SearchBot alone, in both directions', () => {
    const allowed = get('/robots.txt', at(22, 37)).body;
    const blocked = get('/robots.txt', at(23, 37)).body;
    expect(diffRobots(allowed, blocked)).toEqual([
      { ua: 'OAI-SearchBot', removed: ['Allow: /'], added: ['Disallow: /'] },
    ]);
    expect(diffRobots(blocked, get('/robots.txt', at(24, 37)).body)).toEqual([
      { ua: 'OAI-SearchBot', removed: ['Disallow: /'], added: ['Allow: /'] },
    ]);
    for (const p of ['/', '/about/', '/visit/', '/sitemap.xml']) {
      expect(get(p, at(22)).status).toBe(200);
      expect(get(p, at(23))).toEqual(get(p, at(22)));
      expect(get(p).body).toContain('https://' + HOST);
    }
  });

  it('routes the host, serves uncached answers and refuses unknown hosts and paths', () => {
    const config = JSON.parse(
      readFileSync(new URL('../../fixtures/qa-lab/vercel.json', import.meta.url), 'utf8'),
    );
    expect(config.functions['api/robots-flip.mjs']).toEqual({ maxDuration: 10 });
    expect(config.routes).toContainEqual({
      src: '/(.*)',
      has: [{ type: 'host', value: HOST }],
      dest: '/api/robots-flip?path=/$1',
    });
    for (const p of ['/missing', '/__proto__', '/../generate.mjs', null])
      expect(get(p).status).toBe(404);
    expect(get('/robots.txt', at(0), 'healthy.lab.crawlmouse.com').status).toBe(404);

    const call = (headers: Record<string, string>) => {
      const res = {
        statusCode: 0,
        headers: {} as Record<string, string>,
        body: '',
        setHeader(k: string, v: string) {
          this.headers[k] = v;
        },
        end(b: string) {
          this.body = b;
        },
      };
      handler({ url: '/api/robots-flip?path=/robots.txt', headers }, res);
      return res;
    };
    vi.useFakeTimers();
    for (const h of [1, 2]) {
      vi.setSystemTime(at(h));
      const res = call({ host: HOST });
      expect(res.statusCode).toBe(200);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.body).toBe(get('/robots.txt', at(h)).body);
    }
    expect(call({ host: 'internal.test', 'x-forwarded-host': HOST }).statusCode).toBe(200);
    expect(call({ host: 'internal.test' }).statusCode).toBe(404);
  });
});
