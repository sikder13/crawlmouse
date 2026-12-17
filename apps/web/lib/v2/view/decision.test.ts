/**
 * S-12: the first screen's decision block, built from the check. The verdict names the top
 * finding or says nothing material is wrong; the coverage is the pages tested of the pages found;
 * a sample under MIN_GRADEABLE_PAGES is explained in plain words; the access strip has one cell per
 * AI crawler the check holds.
 */
import { MIN_GRADEABLE_PAGES } from '@crawlmouse/types';
import { describe, expect, it } from 'vitest';
import { findCheck, fixture } from '../fixtures';
import { CHECKS } from '../recordings';
import { isAi } from '../sentences';
import {
  accessStrip,
  evidenceOf,
  smallSampleWords,
  verdictConfidence,
  verdictOf,
} from './decision';
import { resultView } from './result';

const NO_MAP = { nodes: [], positions: {} };

describe('decision: the three states', () => {
  it('a site with a confirmed finding names it as the verdict, with the finding’s confidence', () => {
    const d = fixture('bad-site');
    const v = resultView(d, CHECKS.badFirstAudit, { map: NO_MAP });
    expect(v.first.kind).toBe('fix');
    if (v.first.kind !== 'fix') return;
    expect(v.decision.verdict).toBe(`The most important confirmed finding: ${v.first.title}`);
    const top = d.fixes.find((f) => v.triage.fixNow[0] === f.id)!;
    expect(v.decision.confidence).toBe(`Confidence: ${top.confidence}`);
  });

  it('a healthy site says nothing material is wrong, with the coverage and no fixes', () => {
    const d = fixture('clean-site');
    const v = resultView(d, CHECKS.cleanFirstAudit, { map: NO_MAP });
    expect(v.variant).toBe('clean');
    expect(v.decision.verdict).toBe('Nothing material is wrong.');
    expect(v.fixes).toBeNull();
    expect(v.first.kind).toBe('all-clear');
    const c = findCheck(d, CHECKS.cleanFirstAudit).coverage!;
    expect(v.decision.coverage.tested).toBe(c.pages_sampled);
    expect(v.decision.coverage.total).toBe(c.pages_discovered);
  });

  it('a site whose edge withholds the grade leads with the finding to confirm', () => {
    const v = resultView(fixture('challenged-site'), CHECKS.challengedFirstAudit, { map: NO_MAP });
    expect(v.first.kind).toBe('fix');
    if (v.first.kind !== 'fix') return;
    expect(v.first.confirm).not.toBeNull();
    expect(v.decision.verdict).toBe(`The most important finding to confirm: ${v.first.title}`);
  });
});

describe('accessStrip', () => {
  it.each(['bad-site', 'clean-site', 'challenged-site'] as const)(
    '%s: one cell per AI crawler, in the check’s order, never a search engine',
    (name) => {
      const d = fixture(name);
      const check = d.checks[0]!;
      const strip = accessStrip(check);
      expect(strip.map((c) => c.ua)).toEqual(check.crawlers.filter(isAi).map((c) => c.ua));
    },
  );

  it('words each verdict and gives it a shape-carrying pill', () => {
    const crawlers = [
      { ua: 'A', group: 'ai_search', verdict: 'allowed' },
      { ua: 'B', group: 'ai_training', verdict: 'disallowed_by_robots' },
      { ua: 'C', group: 'ai_agent', verdict: 'challenged_ua' },
      { ua: 'D', group: 'ai_search', verdict: 'not_measured' },
      { ua: 'G', group: 'search_engine', verdict: 'allowed' },
    ] as unknown as Parameters<typeof accessStrip>[0]['crawlers'];
    expect(accessStrip({ crawlers })).toEqual([
      { ua: 'A', word: 'allowed', pill: 'ok' },
      { ua: 'B', word: 'blocked', pill: 'bad' },
      { ua: 'C', word: 'challenged', pill: 'warn' },
      { ua: 'D', word: 'not measured', pill: 'unverified' },
    ]);
  });
});

describe('verdictConfidence', () => {
  const crawlers = (...cs: [string, string][]) =>
    cs.map(([verdict, confidence]) => ({
      group: 'ai_search',
      verdict,
      confidence,
    })) as unknown as Parameters<typeof verdictConfidence>[0]['crawlers'];

  it('is the top finding’s own, when there is one', () => {
    expect(verdictConfidence({ crawlers: crawlers() }, { confidence: 'likely' })).toBe('likely');
  });

  it('is the weakest measured crawler’s, without a finding', () => {
    const c = crawlers(
      ['allowed', 'confirmed'],
      ['allowed', 'likely'],
      ['not_measured', 'inconclusive'],
    );
    expect(verdictConfidence({ crawlers: c }, null)).toBe('likely');
  });

  it('is inconclusive when no crawler was measured', () => {
    expect(verdictConfidence({ crawlers: crawlers(['not_measured', 'confirmed']) }, null)).toBe(
      'inconclusive',
    );
  });
});

describe('smallSampleWords: tiny samples in plain words', () => {
  it('says nothing for a sample at or above the floor', () => {
    expect(smallSampleWords({ tested: MIN_GRADEABLE_PAGES, total: 200, groups: 2 })).toBeNull();
    expect(smallSampleWords({ tested: 40, total: 40, groups: 3 })).toBeNull();
  });

  it('names the counts of a small sample, and what that means', () => {
    expect(smallSampleWords({ tested: 3, total: 120, groups: 2 })).toBe(
      'We tested three pages, of the 120 we found. A sample this small is a first look: one unusual page can change the result, so read it as a pointer, not a measure of the whole site.',
    );
  });

  it('says when the small sample is every page found', () => {
    expect(smallSampleWords({ tested: 2, total: 2, groups: 1 })).toMatch(
      /^We tested two pages, every page we found\. /,
    );
    expect(smallSampleWords({ tested: 1, total: 1, groups: 1 })).toMatch(
      /^We tested one page, the only page we found\. /,
    );
  });

  it('says when no page could be tested', () => {
    expect(smallSampleWords({ tested: 0, total: 9, groups: 0 })).toBe(
      'We could not test any page as the AI crawlers, so this result says nothing yet about how they read the site.',
    );
  });

  it('is in plain words: no jargon, no figures beyond the counts', () => {
    for (let tested = 0; tested < MIN_GRADEABLE_PAGES; tested++) {
      const s = smallSampleWords({ tested, total: 50, groups: tested ? 1 : 0 })!;
      expect(s).not.toMatch(/statistic|confidence interval|significan|%/i);
    }
  });
});

describe('verdictOf', () => {
  it('a card with no fix leads with its own title', () => {
    expect(
      verdictOf({
        kind: 'review',
        label: 'Needs your review',
        title: 'No confirmed fix to start with.',
        body: '',
        action: null,
      }),
    ).toBe('No confirmed fix to start with.');
  });
});

describe('evidenceOf', () => {
  const packet = (see: { command: string; today: string; after: string } | null) =>
    ({ verify: { command: 'c', expect: 'e', ua: null, see } }) as never;

  it('is the readable check’s command and what it printed at this check', () => {
    expect(
      evidenceOf({
        packet: packet({ command: 'curl -I x', today: 'HTTP 403', after: '200' }),
        detail: 'd',
      }),
    ).toEqual({ command: 'curl -I x', output: 'HTTP 403' });
  });

  it('falls back to the finding’s description, then to none', () => {
    expect(evidenceOf({ packet: packet(null), detail: 'Seven pages link nowhere.' })).toEqual({
      command: null,
      output: 'Seven pages link nowhere.',
    });
    expect(evidenceOf({ packet: null, detail: null })).toBeNull();
  });
});
