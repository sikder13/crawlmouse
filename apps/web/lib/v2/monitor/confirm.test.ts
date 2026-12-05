/**
 * Owner rule R4 (1 Dec): an alert is confirmed before it is sent. The pure half: what a second read
 * says about one crawler-access change, and what the alert does with one or two reads.
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { Verdict } from '@crawlmouse/types/v2';
import {
  judge,
  needsConfirming,
  settle,
  usableRobots,
  type CheckSide,
  type Reading,
  type RobotsRead,
  type SecondRead,
} from './confirm';
import type { Look } from './sentinel';

const test = (ua: string | null, verdict: Verdict, template_key = '/'): Look => ({
  identity_role: ua === null ? 'control' : 'crawler',
  ua,
  template_key,
  verdict,
  word_count: 500,
});

const robots = (over: Partial<RobotsRead> = {}): RobotsRead => ({
  state: 'rules',
  status: 200,
  from_cache: false,
  body: 'User-agent: *\nAllow: /\n',
  body_complete: true,
  ...over,
});

const crawlerChange = (ua: string, where = 'all pages') => ({
  id: 'c1',
  subject: 'crawler_access' as const,
  ua,
  where,
});

const side = (
  tests: Look[],
  robotsTxt: string | null = 'User-agent: *\nAllow: /\n',
): CheckSide => ({
  tests,
  robotsTxt,
});

const read = (tests: Look[], r: RobotsRead[] = [robots()]): SecondRead => ({ tests, robots: r });

describe('needsConfirming', () => {
  it('asks a second read for crawler access only, in increment 1', () => {
    expect(needsConfirming({ subject: 'crawler_access' })).toBe(true);
    for (const subject of [
      'text_without_js',
      'grade',
      'orphans',
      'content',
      'structure',
      'deploy',
    ] as const) {
      expect(needsConfirming({ subject })).toBe(false);
    }
  });
});

describe('usableRobots: what counts as a second read of robots.txt', () => {
  it('takes a fresh 200 with rules, and a fresh 4xx other than 429 (no robots.txt)', () => {
    expect(usableRobots([robots()])).not.toBeNull();
    expect(usableRobots([robots({ state: 'none', status: 404, body: null })])).not.toBeNull();
  });
  it('refuses a 429 and a 5xx: could not read, never agree', () => {
    expect(usableRobots([robots({ state: 'none', status: 429, body: null })])).toBeNull();
    expect(usableRobots([robots({ state: 'unreachable', status: 503, body: null })])).toBeNull();
    expect(usableRobots([robots({ state: 'unreachable', status: null, body: null })])).toBeNull();
  });
  it('refuses a copy from the worker cache: that is the first read again, not a second one', () => {
    expect(usableRobots([robots({ from_cache: true })])).toBeNull();
  });
  it('refuses a file too large or refused, and no reading at all', () => {
    expect(usableRobots([robots({ state: 'too_large' })])).toBeNull();
    expect(usableRobots([robots({ state: 'refused', status: null })])).toBeNull();
    expect(usableRobots([])).toBeNull();
  });
  it('refuses when any one of several origins could not be read', () => {
    expect(usableRobots([robots(), robots({ status: 503, state: 'unreachable' })])).toBeNull();
  });
});

describe('judge: one crawler change against the second read', () => {
  const blocked = side([test('GPTBot', 'blocked_by_ua_rule'), test(null, 'allowed')]);

  it('agrees when the second read sees the same class on a template the check tested', () => {
    expect(
      judge(crawlerChange('GPTBot'), blocked, read([test('GPTBot', 'blocked_by_ua_rule')])),
    ).toBe('agree');
  });
  it('disagrees when the second read sees the crawler served again', () => {
    expect(judge(crawlerChange('GPTBot'), blocked, read([test('GPTBot', 'allowed')]))).toBe(
      'disagree',
    );
  });
  it('is unread when the second read has no measured answer for that crawler', () => {
    expect(judge(crawlerChange('GPTBot'), blocked, read([test('GPTBot', 'not_measured')]))).toBe(
      'unread',
    );
    expect(judge(crawlerChange('GPTBot'), blocked, read([test('ClaudeBot', 'allowed')]))).toBe(
      'unread',
    );
  });
  it('is unread when the second read tested only templates the check did not', () => {
    expect(
      judge(crawlerChange('GPTBot'), blocked, read([test('GPTBot', 'allowed', '/blog/*')])),
    ).toBe('unread');
  });
  it('a change through robots.txt is unread when robots.txt could not be read again', () => {
    const viaRobots = side([test('GPTBot', 'disallowed_by_robots')]);
    const change = crawlerChange('GPTBot', 'robots.txt');
    const look = [test('GPTBot', 'disallowed_by_robots')];
    expect(judge(change, viaRobots, read(look))).toBe('agree');
    expect(judge(change, viaRobots, read(look, [robots({ status: 429, state: 'none' })]))).toBe(
      'unread',
    );
    expect(judge(change, viaRobots, read(look, [robots({ from_cache: true })]))).toBe('unread');
  });
  it('a 429 on robots.txt that the worker reads as "no file" never becomes "allowed, disagree"', () => {
    // The worker treats any 4xx as no robots.txt, so its crawler answer reads `allowed`.
    const viaRobots = side([test('GPTBot', 'disallowed_by_robots')]);
    const change = crawlerChange('GPTBot', 'robots.txt');
    const look = read(
      [test('GPTBot', 'allowed')],
      [robots({ state: 'none', status: 429, body: null })],
    );
    expect(judge(change, viaRobots, look)).toBe('unread');
  });
  it('the robots.txt row agrees when the second read returns the same file, and disagrees when not', () => {
    const file = 'User-agent: GPTBot\nDisallow: /\n';
    const row = { id: 'r', subject: 'crawler_access' as const, ua: null, where: 'robots.txt' };
    expect(judge(row, side([], file), read([], [robots({ body: file })]))).toBe('agree');
    expect(judge(row, side([], file), read([], [robots({ body: 'User-agent: *\n' })]))).toBe(
      'disagree',
    );
    expect(
      judge(row, side([], file), read([], [robots({ body: file, body_complete: false })])),
    ).toBe('unread');
    expect(
      judge(row, side([], null), read([], [robots({ state: 'none', status: 404, body: null })])),
    ).toBe('agree');
    expect(
      judge(row, side([], file), read([], [robots({ state: 'none', status: 404, body: null })])),
    ).toBe('disagree');
  });
});

describe('settle: one read, or two', () => {
  const at1 = '2026-12-05T15:10:00.000Z';
  const at2 = '2026-12-05T15:20:00.000Z';
  it('sends what agreed, drops what disagreed, and reads again only what was unread', () => {
    const s = settle({ a: 'agree', d: 'disagree', u: 'unread' }, at1, { u: 'agree' }, at2);
    expect(s).toEqual({ dropped: ['d'], seenOnce: [], confirmedAt: at2 });
  });
  it('sends what stayed unread twice, marked seen once', () => {
    const s = settle({ u: 'unread' }, at1, { u: 'unread' }, at2);
    expect(s).toEqual({ dropped: [], seenOnce: ['u'], confirmedAt: null });
  });
  it('drops a change the second read disagreed with', () => {
    expect(settle({ u: 'unread' }, at1, { u: 'disagree' }, at2).dropped).toEqual(['u']);
  });
  it('with no second read needed, the first read time is the confirmation time', () => {
    expect(settle({ a: 'agree' }, at1, null, null)).toEqual({
      dropped: [],
      seenOnce: [],
      confirmedAt: at1,
    });
  });
});

describe('property: no alert without two agreeing reads', () => {
  const reading = fc.constantFrom<Reading>('agree', 'disagree', 'unread');
  it('a change is sent if and only if a read agreed, or both reads could not be taken', () => {
    fc.assert(
      fc.property(
        fc.dictionary(fc.string({ minLength: 1, maxLength: 4 }), fc.tuple(reading, reading)),
        (pairs) => {
          const ids = Object.keys(pairs);
          const first = Object.fromEntries(ids.map((id) => [id, pairs[id]![0]]));
          const second = Object.fromEntries(
            ids.filter((id) => pairs[id]![0] === 'unread').map((id) => [id, pairs[id]![1]]),
          );
          const s = settle(
            first,
            'a',
            ids.some((id) => first[id] === 'unread') ? second : null,
            'b',
          );
          for (const id of ids) {
            const [r1, r2] = pairs[id]!;
            const sent = !s.dropped.includes(id);
            const expected = r1 === 'agree' || (r1 === 'unread' && r2 !== 'disagree');
            expect(sent).toBe(expected);
            // Never a send after a disagreeing read.
            if (r1 === 'disagree' || (r1 === 'unread' && r2 === 'disagree'))
              expect(sent).toBe(false);
            // Sent without agreement only when both reads failed, and then marked.
            const marked = s.seenOnce.includes(id);
            expect(marked).toBe(r1 === 'unread' && r2 === 'unread');
          }
        },
      ),
    );
  });
});
