/** Issue #641: what a robots.txt answer means, and which crawlers' rules two reads differ on. */
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { CRAWLER_REGISTRY_V2, type safeFetch } from '@crawlmouse/engine/v2/pipeline';
import {
  boundedRobots,
  diffRobots,
  fetchRobots,
  ROBOTS_BODY_BYTES,
  robotsChanges,
} from './robots-hourly';

const HOST = 'shop.lab.crawlmouse.com';
type Fetch = typeof safeFetch;
const answers = (status: number, body = ''): Fetch =>
  (async () => ({ status, body })) as unknown as Fetch;
const throws = (message: string): Fetch =>
  (async () => {
    throw new Error(message);
  }) as unknown as Fetch;

describe('fetchRobots', () => {
  it("asks for the site's own robots.txt", async () => {
    const asked: string[] = [];
    await fetchRobots(HOST, (async (url: string) => {
      asked.push(url);
      return { status: 200, body: '' };
    }) as unknown as Fetch);
    expect(asked).toEqual([`https://${HOST}/robots.txt`]);
  });

  it('hashes and keeps a file, and reads a missing one as no rules', async () => {
    expect(await fetchRobots(HOST, answers(200, 'User-agent: *\nDisallow: /a'))).toEqual({
      read: true,
      contentHash: createHash('sha256').update('User-agent: *\nDisallow: /a').digest('hex'),
      body: 'User-agent: *\nDisallow: /a',
    });
    for (const gone of [404, 410]) {
      expect(await fetchRobots(HOST, answers(gone, '<html>Not found</html>'))).toEqual({
        read: true,
        contentHash: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
        body: '',
      });
    }
  });

  it.each([
    ['a refusal', answers(403), 'refused', 'http_403'],
    ['a rate limit', answers(429), 'refused', 'http_429'],
    ['a server error', answers(503), 'failed', 'http_503'],
    ['a page in place of the file', answers(200, ' <!doctype html>'), 'failed', 'web_page'],
    ['a timeout', throws('request timed out'), 'failed', 'timeout'],
    ['a deadline', throws('total deadline exceeded'), 'failed', 'timeout'],
    ['a failed request', throws('ECONNREFUSED'), 'failed', 'request_failed'],
  ])('reads %s as no reading, with a reason', async (_what, fetch, outcome, reason) => {
    const answer = await fetchRobots(HOST, fetch);
    expect(answer).toEqual({ read: false, result: { outcome, reason } });
    expect(reason).toMatch(/^[a-z0-9_]{1,40}$/);
  });
});

describe('boundedRobots', () => {
  it('keeps whole lines within the bound', () => {
    const line = `Disallow: /${'é'.repeat(100)}`;
    const kept = boundedRobots(Array.from({ length: 1000 }, () => line).join('\n'));
    expect(Buffer.byteLength(kept)).toBeLessThanOrEqual(ROBOTS_BODY_BYTES);
    expect(Buffer.byteLength(kept)).toBeGreaterThan(
      ROBOTS_BODY_BYTES - Buffer.byteLength(line) - 2,
    );
    expect(new Set(kept.split('\n'))).toEqual(new Set([line]));
  });

  it('drops the characters Postgres refuses', () => {
    expect(boundedRobots('Disallow: /a\u0000b')).not.toContain('\u0000');
  });
});

describe('diffRobots', () => {
  const FILE = 'User-agent: *\nDisallow: /cart\nDisallow: /admin\nAllow: /admin/help\n';

  it('finds nothing in the same rules in another order, with other space, case and comments', () => {
    const same =
      '# rules\r\n\r\nuser-agent:   *\r\nAllow:/admin/help\r\n  Disallow:  /admin  # staff\r\nDISALLOW: /cart\r\nDisallow: /cart\r\n';
    expect(diffRobots(FILE, same)).toEqual([]);
    expect(diffRobots(same, FILE)).toEqual([]);
  });

  it('names only the crawler whose own group changed', () => {
    expect(diffRobots(FILE, `${FILE}\nUser-agent: GPTBot\nDisallow: /\n`)).toEqual([
      {
        ua: 'GPTBot',
        removed: ['Allow: /admin/help', 'Disallow: /admin', 'Disallow: /cart'],
        added: ['Disallow: /'],
      },
    ]);
  });

  it('answers the same whichever order the file gives the rules in', () => {
    const a = diffRobots('', 'User-agent: *\nDisallow: /b\nDisallow: /a\n');
    const b = diffRobots('', 'User-agent: *\nDisallow: /a\nDisallow: /b\n');
    expect(a).toEqual(b);
    expect(a).toHaveLength(CRAWLER_REGISTRY_V2.length);
  });
});

describe('robotsChanges', () => {
  it('is one change naming no crawler when all changed alike, else one each', () => {
    const all = robotsChanges(diffRobots('', 'User-agent: *\nDisallow: /\n'));
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({
      ua: null,
      cause: { diff: { removed: [], added: ['Disallow: /'] } },
    });
    const two = robotsChanges(
      diffRobots('', 'User-agent: GPTBot\nUser-agent: ClaudeBot\nDisallow: /\n'),
    );
    expect(two.map((c) => c.ua).sort()).toEqual(['ClaudeBot', 'GPTBot']);
    expect(robotsChanges([])).toEqual([]);
  });

  it('quotes 50 lines at most, and says how many it left out', () => {
    const many = Array.from({ length: 60 }, (_, i) => `Disallow: /p${i}`).join('\n');
    const [c] = robotsChanges(diffRobots('', `User-agent: *\n${many}\n`));
    expect(c!.cause.diff!.added).toHaveLength(50);
    expect(c).toMatchObject({
      evidence: { class: 'declared', pointer: '/robots.txt' },
      before: [],
      after: c!.cause.diff!.added,
    });
    expect(c!.cause.text).toBe(
      'robots.txt changed: 60 rules added, 0 removed. 10 rules not quoted.',
    );
  });
});
