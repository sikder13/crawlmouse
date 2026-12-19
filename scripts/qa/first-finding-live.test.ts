import { describe, expect, it } from 'vitest';
import liveSites from '../../fixtures/qa-regression/live-sites.json' with { type: 'json' };
import { ALLOW_SKIP, CASES, exitStatus, siteFor, type Outcome } from './first-finding-live';

// S-09 (#485). No test here fetches a site: importing the script runs no probe, because its run is
// guarded to the case where the script is the process entrypoint.

describe('exitStatus: an incomplete run fails', () => {
  const run = (outcomes: Outcome[], allowSkip = false) => exitStatus(outcomes, { allowSkip });

  it('exits 0 when every row is PASS', () => {
    expect(run(Array<Outcome>(8).fill('PASS'))).toBe(0);
  });

  it('exits 1 when a row is FAIL, with or without --allow-skip', () => {
    const rows: Outcome[] = ['PASS', 'PASS', 'FAIL', 'PASS', 'PASS', 'PASS', 'PASS', 'PASS'];
    expect(run(rows)).toBe(1);
    expect(run(rows, true)).toBe(1);
  });

  it('exits 1 when a row is SKIP and --allow-skip is not passed', () => {
    // The run PR #468 recorded: 3 pass, 0 fail, 5 skipped.
    const rows: Outcome[] = ['SKIP', 'SKIP', 'SKIP', 'SKIP', 'PASS', 'SKIP', 'PASS', 'PASS'];
    expect(run(rows)).toBe(1);
    expect(run(['PASS', 'PASS', 'PASS', 'PASS', 'PASS', 'PASS', 'PASS', 'SKIP'])).toBe(1);
  });

  it('exits 0 with SKIP rows only when --allow-skip is passed', () => {
    const rows: Outcome[] = ['SKIP', 'SKIP', 'SKIP', 'SKIP', 'PASS', 'SKIP', 'PASS', 'PASS'];
    expect(run(rows, true)).toBe(0);
    expect(ALLOW_SKIP).toBe('--allow-skip');
  });

  it('exits 1 on a FAIL and a SKIP together, even with --allow-skip', () => {
    expect(run(['FAIL', 'SKIP'], true)).toBe(1);
  });
});

describe('live-sites.json', () => {
  const sites: Record<string, unknown> = liveSites.sites;

  it.each(CASES)('case %i has a non-null URL', (n) => {
    const url = sites[String(n)];
    expect(url).not.toBeNull();
    expect(typeof url).toBe('string');
    expect(['http:', 'https:']).toContain(new URL(url as string).protocol);
  });

  it('names cases 1 to 8 and no other', () => {
    expect(Object.keys(sites).sort()).toEqual(['1', '2', '3', '4', '5', '6', '7', '8']);
    expect([...CASES]).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });
});

describe('siteFor', () => {
  it('reads the site from live-sites.json', () => {
    expect(siteFor(4, [])).toBe(liveSites.sites['4']);
  });

  it('keeps the --caseN=<url> override', () => {
    expect(siteFor(1, ['--', '--case1=https://example.com/pricing'])).toBe(
      'https://example.com/pricing',
    );
    expect(siteFor(2, ['--case1=https://example.com/pricing'])).toBe(liveSites.sites['2']);
  });
});
