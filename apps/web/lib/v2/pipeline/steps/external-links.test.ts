/**
 * F-11's external links check, its step bodies under the orchestration that runs them
 * (inngest/external-links.ts): the plan gate, the cap, what is stored, and what a retry asks again.
 * The crawl batch is a recorded one with external links added; the requests are answered here.
 */
import { describe, expect, it } from 'vitest';
import { GRADE_VERSION, MAX_EXTERNAL_PROBES, safeFetch } from '@crawlmouse/engine/v2/pipeline';
import type { CrawlBatchResult, ExternalLinks } from '@crawlmouse/types/v2';
import {
  CHECK,
  SITE_ID,
  readRecorded,
  recordedInput,
} from '../../../../../../packages/engine/fixtures/v2/build/recorded';
import {
  EXTERNAL_LINKS_STEP_S,
  EXTERNAL_LINKS_WALL_S,
  runExternalLinks,
} from '../../../../../../inngest/external-links';
import type { CheckFinished } from '../../../../../../inngest/check-events';
import { putJson } from '../evidence';
import { storedExternalLinks } from '../external-links';
import { memoryStore, queuedCheck } from '../test-support/fakes';
import { memoryEvidenceStore } from '../test-support/memory-evidence';
import { UNUSED_PERSIST_DB } from '../test-support/unused-persist-db';
import { NO_DAILY_BUDGET, externalLinkSteps, type StepDeps } from './index';

const T0 = Date.parse('2026-11-05T02:30:00Z');
const ACCOUNT = '40000000-0000-4000-8000-000000000001';
const FINISHED: CheckFinished = {
  checkId: CHECK,
  siteId: SITE_ID,
  accountId: ACCOUNT,
  status: 'finished',
};

const crawled = readRecorded('batches').find((b): b is CrawlBatchResult => b.kind === 'crawl')!;

const linksTo = (urls: readonly string[]): ExternalLinks => ({
  links: urls.map((url) => ({ url, pages: [0] })),
  not_kept: 0,
});

interface Setup {
  tier?: 'free' | 'pro' | 'agency';
  external_links?: ExternalLinks;
  /** The status each URL answers with; `clock` lets an answer take time. */
  answer?: (url: string, clock: { now: number }) => number;
  fetch?: typeof safeFetch;
}

async function setup({ tier = 'pro', external_links, answer = () => 200, fetch }: Setup) {
  const clock = { now: T0 };
  const iso = () => new Date(clock.now).toISOString();
  const { store, tiers } = memoryStore(
    recordedInput().site,
    [queuedCheck(CHECK, SITE_ID, iso(), GRADE_VERSION)],
    iso,
  );
  tiers.set(ACCOUNT, tier);
  const evidence = memoryEvidenceStore();
  const path = 'crawl-1.json.gz';
  await putJson(evidence, path, { ...crawled, external_links });
  await store.upsertBatch({ check_id: CHECK, batch: 1, kind: 'crawl', posted_at: iso() } as never);
  await store.endBatch(CHECK, 1, {
    status: 'done',
    finished_at: iso(),
    result_path: path,
  } as never);
  const asked: string[] = [];
  const answered = (async (url: string) => {
    asked.push(url);
    return { status: answer(url, clock), headers: {}, finalUrl: url, body: '' };
  }) as unknown as typeof safeFetch;
  const deps: StepDeps = {
    store,
    evidence,
    persistDb: UNUSED_PERSIST_DB,
    worker: () => null,
    now: () => clock.now,
    nonce: () => 'nonce-0000000000000000',
    env: {},
    render: {
      client: { content: async () => ({ ok: false }) } as never,
      caps: { perCheckMs: 0, perDayMs: 0 },
      daily: NO_DAILY_BUDGET,
      inFlight: 1,
    },
    discover: { fetch: fetch ?? answered, userAgent: 'UA', now: () => clock.now },
  };
  const steps = externalLinkSteps(deps);
  const run = (check: CheckFinished = FINISHED) =>
    runExternalLinks({ check, step: { run: (_id, fn) => fn() } }, steps);
  const stored = (accountId: string | null = ACCOUNT) =>
    storedExternalLinks(evidence, { accountId, siteId: SITE_ID, checkId: CHECK });
  return { asked, clock, run, steps, stored };
}

const two = linksTo(['https://a.example/', 'https://b.example/']);

describe('who gets the external links check', () => {
  it('a Free account: no request is sent and nothing is stored', async () => {
    const s = await setup({ tier: 'free', external_links: two });
    expect(await s.run()).toEqual({ links: 0, probes: 0, not_reached: 0 });
    expect(s.asked).toEqual([]);
    expect(await s.stored()).toBeNull();
  });

  it('a check no account keeps: no request is sent and nothing is stored', async () => {
    const s = await setup({ external_links: two });
    expect((await s.run({ ...FINISHED, accountId: null })).links).toBe(0);
    expect(s.asked).toEqual([]);
    expect(await s.stored(null)).toBeNull();
  });

  it.each(['pro', 'agency'] as const)(
    'a %s account: each link is asked and stored',
    async (tier) => {
      const s = await setup({
        tier,
        external_links: two,
        answer: (url) => (url.includes('a.example') ? 404 : 200),
      });
      expect(await s.run()).toEqual({ links: 2, probes: 1, not_reached: 0 });
      const stored = await s.stored();
      expect(stored).toMatchObject({ version: 1, state: 'done', found: 2, not_kept: 0 });
      expect(stored!.links.map((l) => [l.url, l.source_pages, l.outcome?.result])).toEqual([
        ['https://a.example/', 1, 'broken_4xx'],
        ['https://b.example/', 1, 'ok'],
      ]);
      expect(stored!.links[0]!.sample_pages).toHaveLength(1);
    },
  );
});

describe('what is asked', () => {
  it(`at most ${MAX_EXTERNAL_PROBES} URLs, with the number found stored`, async () => {
    const urls = Array.from({ length: 620 }, (_, i) => `https://h${i}.example/`);
    const s = await setup({ external_links: linksTo(urls) });
    expect((await s.run()).links).toBe(500);
    expect(new Set(s.asked).size).toBe(500);
    const stored = await s.stored();
    expect(stored!.links).toHaveLength(500);
    expect(stored!.found).toBe(620);
  });

  it('nothing for a check whose worker recorded no external links, and no result is stored', async () => {
    const s = await setup({ external_links: undefined });
    expect((await s.run()).links).toBe(0);
    expect(await s.stored()).toBeNull();
  });

  it('nothing for a site that links nowhere, and that result is stored', async () => {
    const s = await setup({ external_links: linksTo([]) });
    expect((await s.run()).probes).toBe(0);
    expect(await s.stored()).toMatchObject({ state: 'done', found: 0, links: [] });
  });

  it('an address the SSRF guard refuses is not connected to, and is not called broken', async () => {
    const s = await setup({
      external_links: linksTo(['http://127.0.0.1:9/', 'http://169.254.169.254/latest/meta-data']),
      fetch: safeFetch,
    });
    await s.run();
    for (const l of (await s.stored())!.links)
      expect(l.outcome).toMatchObject({ result: 'not_checked', why: 'refused_address' });
  });
});

describe('time and retries', () => {
  it('a second probe asks only the links with no answer', async () => {
    const s = await setup({
      external_links: linksTo(['https://one.example/1', 'https://one.example/2']),
      // The first answer uses up the step, so the second URL waits for the next one.
      answer: (_url, clock) => {
        clock.now += EXTERNAL_LINKS_STEP_S * 1000;
        return 200;
      },
    });
    await s.steps.plan(FINISHED);
    expect((await s.steps.probe(FINISHED, EXTERNAL_LINKS_STEP_S * 1000)).left).toBe(1);
    expect((await s.stored())!.state).toBe('running');
    expect((await s.steps.probe(FINISHED, EXTERNAL_LINKS_STEP_S * 1000)).left).toBe(0);
    expect(s.asked).toEqual(['https://one.example/1', 'https://one.example/2']);
    expect((await s.stored())!.state).toBe('done');
  });

  it('links left when the time ends are stored as not reached, and the check is done', async () => {
    const s = await setup({
      external_links: linksTo(['https://one.example/1', 'https://one.example/2']),
      answer: (_url, clock) => {
        clock.now += EXTERNAL_LINKS_WALL_S * 1000;
        return 200;
      },
    });
    expect(await s.run()).toEqual({ links: 2, probes: 1, not_reached: 1 });
    const stored = await s.stored();
    expect(stored!.state).toBe('done');
    expect(stored!.links.map((l) => l.outcome?.why)).toEqual([null, 'not_reached']);
  });

  it('ending a check that planned nothing stores nothing', async () => {
    const s = await setup({ tier: 'free', external_links: two });
    expect(await s.steps.finish(FINISHED)).toEqual({ not_reached: 0 });
    expect(await s.stored()).toBeNull();
  });
});
