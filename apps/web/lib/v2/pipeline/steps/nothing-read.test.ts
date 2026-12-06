import { describe, expect, it } from 'vitest';
import { GRADE_VERSION } from '@crawlmouse/engine/v2/pipeline';
import type { AccessBatchResult, CrawlBatchResult, Finding } from '@crawlmouse/types/v2';
import {
  CHECK,
  SITE,
  accessBatch,
  crawlBatch,
  crawlRow,
} from '../../../../../../packages/engine/fixtures/v2/build/rows';
import { recordedInput } from '../../../../../../packages/engine/fixtures/v2/build/recorded';
import { failureReasonOf, type CheckRequested } from '../../../../../../inngest/check-events';
import { putJson } from '../evidence';
import { memoryStore, queuedCheck } from '../test-support/fakes';
import { memoryEvidenceStore } from '../test-support/memory-evidence';
import { NO_DAILY_BUDGET, checkSteps, type StepDeps } from './index';
import { pathOf } from './stored';

const HOME = 'https://example.test/';
const EVENT: CheckRequested = {
  checkId: CHECK,
  siteId: SITE,
  accountId: null,
  host: 'example.test',
  homepageUrl: HOME,
  trigger: 'first_audit',
  pageCap: 25,
};

/** The build step over one stored crawl batch, on a check that has been claimed. */
async function buildOver(
  result: CrawlBatchResult,
  access?: AccessBatchResult,
  event: CheckRequested = EVENT,
) {
  const at = '2026-11-22T12:00:00.000Z';
  const { store } = memoryStore(
    { ...recordedInput().site, id: SITE },
    [queuedCheck(CHECK, SITE, at, GRADE_VERSION)],
    () => at,
  );
  await store.claim(CHECK, 'run-1', null as never);
  const evidence = memoryEvidenceStore();
  const path = `anon/${SITE}/${CHECK}/batch-1.json.gz`;
  await putJson(evidence, path, result);
  await store.upsertBatch({
    check_id: CHECK,
    batch: 1,
    kind: 'crawl',
    nonce: 'n',
    posted_at: at,
  } as never);
  await store.endBatch(CHECK, 1, {
    status: 'done',
    result_path: path,
    finished_at: at,
    summary: {},
  } as never);
  if (access) {
    const accessPath = `anon/${SITE}/${CHECK}/batch-2.json.gz`;
    await putJson(evidence, accessPath, access);
    await store.upsertBatch({
      check_id: CHECK,
      batch: 2,
      kind: 'access',
      nonce: 'm',
      posted_at: at,
    } as never);
    await store.endBatch(CHECK, 2, {
      status: 'done',
      result_path: accessPath,
      finished_at: at,
      summary: {},
    } as never);
  }
  await putJson(evidence, pathOf(event, 'seeds'), [
    { url: event.homepageUrl, source: 'homepage', lastmod: null },
  ]);
  await putJson(evidence, pathOf(event, 'render'), { pages: [] });
  const deps = {
    store,
    evidence,
    now: () => Date.parse(at),
    env: { VERCEL_GIT_COMMIT_SHA: 'a'.repeat(40) },
    render: { daily: NO_DAILY_BUDGET },
  } as unknown as StepDeps;
  let deferred = false;
  const error = await checkSteps(deps)
    .build(event, {} as never)
    .then(
      (out) => {
        deferred = (out as { defer?: unknown } | undefined)?.defer !== undefined;
        return null;
      },
      (e: unknown) => e,
    );
  return { error, built: evidence.objects.has(pathOf(event, 'built')), deferred };
}

const dead = (why: 'network' | 'server_error'): CrawlBatchResult => ({
  ...crawlBatch(1, [crawlRow({ url: HOME, outcome: 'not_requested' })]),
  findings: [{ kind: 'robots_unreachable', origin: 'https://example.test', why } as Finding],
});

describe('the build step, on a crawl that read no page', () => {
  it('fails site_unreachable for a host that did not answer, and stores no built check', async () => {
    const { error, built } = await buildOver(dead('network'));
    expect(failureReasonOf(error)).toBe('site_unreachable');
    expect(built).toBe(false);
  });

  it('reads the crawl batches only: an access batch beside them changes nothing', async () => {
    const { error } = await buildOver(dead('network'), accessBatch(2, []));
    expect(failureReasonOf(error)).toBe('site_unreachable');
  });

  it('fails nothing_read for a host that answered and gave us no page', async () => {
    const { error, built } = await buildOver(dead('server_error'));
    expect(failureReasonOf(error)).toBe('nothing_read');
    expect(built).toBe(false);
  });
});

/** The homepage as buildCheck keys it: canonical, so a crawl that passes the gate builds. */
const ROOT = 'https://example.test';
const AT_ROOT: CheckRequested = { ...EVENT, homepageUrl: ROOT };

/** A crawl batch whose pages answered these statuses, one page each, the homepage first. */
const answered = (statuses: readonly number[]): CrawlBatchResult =>
  crawlBatch(
    1,
    statuses.map((status, i) =>
      crawlRow({ url: i === 0 ? ROOT : `${ROOT}/p${i}`, outcome: 'fetched', status }),
    ),
  );

// ebay (staging fe4ab547): every one of 500 pages answered 403, and the check ended `finished`
// with nothing measured. Nothing was graded, so it fails nothing_read before it is built.
describe('the build step, on a crawl whose every page answered without a 2xx', () => {
  it.each([
    ['every page 403', [403, 403, 403, 403]],
    ['every page 404', [404, 404, 404]],
    ['403s and 404s', [403, 404, 403]],
  ] as const)('fails nothing_read for %s, and stores no built check', async (_, statuses) => {
    const { error, built } = await buildOver(answered(statuses), undefined, AT_ROOT);
    expect(failureReasonOf(error)).toBe('nothing_read');
    expect(built).toBe(false);
  });

  it.each([
    ['some pages 200', [200, 403, 200, 404]],
    ['one page, 200', [200]],
  ] as const)(
    'goes on as before for %s: built, or deferred to continue (R1)',
    async (_, statuses) => {
      const { error, built, deferred } = await buildOver(answered(statuses), undefined, AT_ROOT);
      expect(error).toBeNull();
      // R1: a first run whose crawl or sample is unfinished continues later instead of storing a
      // built check now. Either way it is not failed: a page answered 200.
      expect(built || deferred).toBe(true);
    },
  );
});
