/**
 * A look's robots.txt read, hourly or manual (issue #641): the request, what its answer means, and
 * which crawlers' rules differ from the last read's.
 *
 * What an answer means. A 2xx is the file. A 404 or 410 is no file, which disallows nothing. Any other
 * 4xx refused us; a 5xx, a timeout, a request that failed, or a web page in place of the file is a
 * failed read. A refused or failed read says nothing about any crawler, so it is never compared.
 */
import { createHash } from 'node:crypto';
import {
  CRAWLER_REGISTRY_V2,
  parseRobotsTxt,
  type safeFetch,
} from '@crawlmouse/engine/v2/pipeline';
import { toPersistableText } from '@crawlmouse/engine/text-safety';
import type { Change } from '@crawlmouse/types/v2';
import { CRAWL_USER_AGENT } from '../pipeline/discover';
import { homepageOf } from '../pipeline/request';
import { evidenceAt, QUOTED_LINES, quotedLines } from '../record/record-event';
import type { LookResult, RobotsRead } from './look-store';

/** What `looks.body` holds at most, in bytes. */
export const ROBOTS_BODY_BYTES = 65_536;
/** What is read of the file: what a crawler must read of it (RFC 9309 §2.5). */
const ROBOTS_READ_BYTES = 500 * 1024;
const ROBOTS_TIMEOUT_MS = 10_000;

export type RobotsAnswer =
  | ({ read: true } & RobotsRead)
  | { read: false; result: Extract<LookResult, { reason: string }> };

const failed = (reason: string): RobotsAnswer => ({
  read: false,
  result: { outcome: 'failed', reason },
});

/**
 * The text as the row holds it: control characters out, and whole lines only within the bound, so a
 * rule the bound would cut is left out rather than made wider.
 */
export function boundedRobots(text: string): string {
  const kept: string[] = [];
  let bytes = 0;
  for (const line of text.split('\n')) {
    const clean = toPersistableText(line, ROBOTS_READ_BYTES);
    bytes += Buffer.byteLength(clean) + 1;
    // The last line kept has no newline after it.
    if (bytes - 1 > ROBOTS_BODY_BYTES) break;
    kept.push(clean);
  }
  return kept.join('\n');
}

const robotsRead = (text: string): RobotsAnswer => ({
  read: true,
  // Of what was read, not of what is kept: a change past the bound is still a change of hash.
  contentHash: createHash('sha256').update(text).digest('hex'),
  body: boundedRobots(text),
});

/** Asks a site for its robots.txt once, as our identified crawler, through the SSRF guard. */
export async function fetchRobots(host: string, fetch: typeof safeFetch): Promise<RobotsAnswer> {
  let res: Awaited<ReturnType<typeof safeFetch>>;
  try {
    res = await fetch(new URL('/robots.txt', homepageOf(host)).href, {
      userAgent: CRAWL_USER_AGENT,
      timeoutMs: ROBOTS_TIMEOUT_MS,
      totalDeadlineMs: ROBOTS_TIMEOUT_MS,
      keepBytes: ROBOTS_READ_BYTES,
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : '';
    return failed(/timed out|deadline exceeded/i.test(message) ? 'timeout' : 'request_failed');
  }
  const { status, body } = res;
  if (status === 404 || status === 410) return robotsRead('');
  if (status >= 400 && status < 500) {
    return { read: false, result: { outcome: 'refused', reason: `http_${status}` } };
  }
  if (status < 200 || status >= 300) return failed(`http_${status}`);
  // A challenge or an app's catch-all page: read as rules it would say every rule had gone.
  if (body.trimStart().startsWith('<')) return failed('web_page');
  return robotsRead(body);
}

/** One crawler's rules that differ between two reads, as robots.txt lines. */
export interface RulesDiff {
  ua: string;
  removed: string[];
  added: string[];
}

/** The rules of the group that binds each search and AI crawler, as sorted distinct lines. */
export function rulesOf(text: string): Map<string, string[]> {
  const { rules } = parseRobotsTxt(text);
  const group = (agent: string) => (Object.hasOwn(rules, agent) ? rules[agent] : undefined);
  return new Map(
    CRAWLER_REGISTRY_V2.map((c) => {
      const own = group(c.robots_token.toLowerCase()) ?? group('*');
      const lines = [
        ...(own?.allow ?? []).map((path) => `Allow: ${path}`),
        ...(own?.disallow ?? []).map((path) => `Disallow: ${path}`),
      ];
      return [c.token, [...new Set(lines)].sort()];
    }),
  );
}

/**
 * The crawlers whose rules differ, in the registry's order. Rules are compared as sets, so their order
 * in the file and the space around them change nothing, and neither does a move to another group
 * that says the same.
 */
export function diffRobots(before: string, after: string): RulesDiff[] {
  const was = rulesOf(before);
  const now = rulesOf(after);
  return [...now].flatMap(([ua, rules]) => {
    const had = was.get(ua)!;
    const removed = had.filter((r) => !rules.includes(r));
    const added = rules.filter((r) => !had.includes(r));
    return removed.length + added.length > 0 ? [{ ua, removed, added }] : [];
  });
}

const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;

/** What an event says of a crawler's rules, or of every crawler's when they all changed alike. */
export interface RobotsChange {
  ua: string | null;
  summary: string;
  cause: NonNullable<Change['cause']>;
  evidence: NonNullable<Change['evidence']>;
  /** The rules that went. */
  before: string[];
  /** The rules that came. */
  after: string[];
}

/** One change per crawler; one in all, naming none, when every crawler's rules changed alike. */
export function robotsChanges(diffs: readonly RulesDiff[]): RobotsChange[] {
  const first = diffs[0];
  if (!first) return [];
  const said = (d: RulesDiff) => JSON.stringify([d.removed, d.added]);
  const alike =
    diffs.length === CRAWLER_REGISTRY_V2.length && diffs.every((d) => said(d) === said(first));
  return (alike ? [{ ...first, ua: null }] : diffs).map(({ ua, removed, added }) => {
    const left =
      Math.max(0, removed.length - QUOTED_LINES) + Math.max(0, added.length - QUOTED_LINES);
    const moved = `${count(added.length, 'rule')} added, ${removed.length} removed`;
    const [before, after] = [quotedLines(removed), quotedLines(added)];
    return {
      ua,
      summary: `robots.txt rules for ${ua ?? 'every crawler we track'} changed: ${moved}`,
      cause: {
        text: `robots.txt changed: ${moved}.${left > 0 ? ` ${count(left, 'rule')} not quoted.` : ''}`,
        changed_at: null,
        diff: { removed: before, added: after },
      },
      evidence: evidenceAt('declared', '/robots.txt'),
      before,
      after,
    };
  });
}
