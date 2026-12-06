/**
 * What a crawl batch recorded of a robots.txt it could not use (bombas, staging check 719094c5: 429
 * to our robots.txt, `why: challenged`; webflow, cd710b21: `why: network`), kept on the batch row so
 * the failed check's page can say what happened instead of calling a refusal "unreachable".
 */
import { describe, expect, it } from 'vitest';
import { robotsMissOf, robotsMissesOf } from './robots-miss';

const finding = (origin: string, why: string) => ({ kind: 'robots_unreachable', origin, why });
const evidence = (origin: string, status: number | null, state = 'unreachable') => ({
  origin,
  state,
  status,
});
const result = (findings: unknown[], robots: unknown[]) =>
  ({ kind: 'crawl', findings, robots, pages: [] }) as unknown as Parameters<
    typeof robotsMissesOf
  >[0];

describe('robotsMissesOf: a batch’s robots.txt that could not be used', () => {
  it('keeps each robots_unreachable finding with the status its origin answered', () => {
    expect(
      robotsMissesOf(
        result(
          [
            finding('https://bombas.test', 'challenged'),
            finding('https://www.bombas.test', 'network'),
            { kind: 'budget_spent', budget: 'requests' },
          ],
          [evidence('https://bombas.test', 429), evidence('https://www.bombas.test', null)],
        ),
      ),
    ).toEqual([
      { origin: 'https://bombas.test', why: 'challenged', status: 429 },
      { origin: 'https://www.bombas.test', why: 'network', status: null },
    ]);
  });

  it('gives no status where the origin has no robots.txt evidence', () => {
    expect(robotsMissesOf(result([finding('https://a.test', 'timeout')], []))).toEqual([
      { origin: 'https://a.test', why: 'timeout', status: null },
    ]);
  });

  // CTO note 068: no cut. The page reads one origin's entry (the homepage's), so a cut could drop the
  // very entry it reads and fall back to words that say less, without saying anything was withheld.
  it('keeps every finding, however many origins missed, so the homepage origin is never cut', () => {
    const origins = Array.from({ length: 200 }, (_, i) => `https://s${i}.bombas.test`);
    const kept = robotsMissesOf(
      result(
        origins.map((o) => finding(o, 'challenged')),
        origins.map((o) => evidence(o, 429)),
      ),
    );
    expect(kept).toHaveLength(200);
    const row = { kind: 'crawl', summary: { pages: 0, robots_unreachable: kept } };
    expect(robotsMissOf([row], origins[199]!)).toEqual({ why: 'challenged', status: 429 });
  });

  it('is empty for a batch whose robots.txt was usable, and for an access batch', () => {
    expect(robotsMissesOf(result([], [evidence('https://a.test', 200, 'rules')]))).toEqual([]);
    const access = { kind: 'access', findings: [finding('https://a.test', 'network')], robots: [] };
    expect(robotsMissesOf(access as unknown as Parameters<typeof robotsMissesOf>[0])).toEqual([]);
  });
});

describe('robotsMissOf: the homepage origin’s, read back from the batch rows', () => {
  const row = (kind: string, robots_unreachable?: unknown) => ({
    kind,
    summary: { pages: 0, ...(robots_unreachable !== undefined && { robots_unreachable }) },
  });
  const HOME = 'https://bombas.test';

  it('is the homepage origin’s, whichever crawl batch kept it', () => {
    expect(
      robotsMissOf(
        [
          row('crawl', [{ origin: 'https://www.bombas.test', why: 'network', status: null }]),
          row('crawl', [{ origin: HOME, why: 'challenged', status: 429 }]),
        ],
        HOME,
      ),
    ).toEqual({ why: 'challenged', status: 429 });
  });

  it.each([
    [
      'only another origin’s',
      [row('crawl', [{ origin: 'https://www.bombas.test', why: 'network', status: null }])],
    ],
    ['a row read before it was kept', [row('crawl')]],
    ['an access batch’s', [row('access', [{ origin: HOME, why: 'network', status: null }])]],
    [
      'a word that is not a why',
      [row('crawl', [{ origin: HOME, why: 'client_error', status: 404 }])],
    ],
    ['no rows', []],
  ] as const)('is null for %s', (_, rows) => {
    expect(robotsMissOf([...rows], HOME)).toBeNull();
  });
});
