/**
 * too_few_pages_read on each screen: the AI letter withheld because the crawl was cut short before
 * MIN_GRADEABLE_PAGES pages it could grade. What a reader is told is built from the check's own
 * coverage (how many gradeable pages were read, and which of the site, the time budget or the page cap
 * stopped the crawl), so these vary those fields and read each cause and count back out of the copy.
 */
import { MIN_GRADEABLE_PAGES } from '@crawlmouse/types';
import type { Check, Fix, WithheldReason } from '@crawlmouse/types/v2';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { findCheck, fixture } from './fixtures';
import { helpArticles } from './help/articles';
import { CHECKS } from './recordings';
import { buildPublicSnapshot } from './reports/build-snapshot';
import { aiWithheldSummary, pagesReadSentence } from './sentences';
import { AI_WAITING, aiUnmeasured, effectHeadline } from './view/effect-headline';
import { resultView } from './view/result';
import { nojsView } from './view/segment/nojs';
import { numberWord } from './words';

type Causes = { at_cap: boolean; time_ran_out: boolean; site_stopped: boolean };
type Stopped = Causes & { refused?: true };
const CAUSE = {
  site_stopped: 'the site stopped it',
  time_ran_out: 'its time ran out',
  at_cap: 'it reached its page cap of',
} as const;

/** The bad site's first check, cut short as `stopped` says after `gradeable` gradeable pages. */
function cutShort(
  gradeable: number,
  stopped: Stopped,
  reasons: WithheldReason[] = ['too_few_pages_read'],
) {
  const d = structuredClone(fixture('bad-site'));
  const c = findCheck(d, CHECKS.badFirstAudit);
  const ai = c.ai_readability!;
  c.ai_readability = {
    ...ai,
    withheld: true,
    withheld_reasons: reasons,
    total: null,
    grade: null,
  } as Check['ai_readability'];
  c.coverage = {
    ...c.coverage!,
    gradeable,
    stopped: { page_cap: 50, ...stopped },
  };
  return { d, c };
}

const NONE: Stopped = { at_cap: false, time_ran_out: false, site_stopped: false };

describe('pagesReadSentence: what was read, and why the crawl stopped, from the record', () => {
  it('names each cause the record holds and no other, and the count of pages read', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: MIN_GRADEABLE_PAGES - 1 }),
        fc.record({ at_cap: fc.boolean(), time_ran_out: fc.boolean(), site_stopped: fc.boolean() }),
        (n, stopped) => {
          const { c } = cutShort(n, stopped);
          const s = pagesReadSentence(c);
          for (const k of Object.keys(CAUSE) as (keyof Causes)[]) {
            expect(s.includes(CAUSE[k]), `${k} ${JSON.stringify(stopped)}: ${s}`).toBe(stopped[k]);
          }
          if (stopped.at_cap) expect(s).toContain('page cap of 50');
          if (n === 0) expect(s).toContain('before it read any page we can grade');
          else
            expect(s).toContain(
              `after ${numberWord(n)} ${n === 1 ? 'page' : 'pages'} we can grade`,
            );
          expect(s).toContain(`at least ${numberWord(MIN_GRADEABLE_PAGES)}`);
          // with no cause recorded, it is not said to be cut short by anything
          if (!stopped.at_cap && !stopped.time_ran_out && !stopped.site_stopped) {
            expect(s).toMatch(/^The crawl did not finish/);
          }
        },
      ),
    );
  });

  it('reads, for a site that stopped the crawl at four pages', () => {
    const { c } = cutShort(4, { ...NONE, site_stopped: true });
    expect(pagesReadSentence(c)).toBe(
      'The crawl was cut short (the site stopped it) after four pages we can grade. The AI readability letter needs at least five, so none is given.',
    );
  });

  it('names no cause for a crawl the site refused: the result says that once (S-610)', () => {
    const every = { at_cap: true, time_ran_out: true, site_stopped: true, refused: true as const };
    const said = (n: number) => pagesReadSentence(cutShort(n, every).c);
    const NEEDS = 'The AI readability letter needs at least five, so none is given.';
    expect(said(4)).toBe(`This audit read four pages we can grade. ${NEEDS}`);
    expect(said(1)).toBe(`This audit read one page we can grade. ${NEEDS}`);
    expect(said(0)).toBe(`This audit read no pages we can grade. ${NEEDS}`);
  });

  it('says nothing of a count it does not have', () => {
    const { c } = cutShort(3, { ...NONE, time_ran_out: true });
    c.coverage = null;
    expect(pagesReadSentence(c)).toBe(
      `The crawl did not finish before it read ${numberWord(MIN_GRADEABLE_PAGES)} pages we can grade, so the AI readability letter is not given.`,
    );
  });
});

describe('the overview card and the check page tile (aiWithheldSummary, resultView)', () => {
  it('leads with the pages-read sentence and gives no other reason when it is the only one', () => {
    const { c } = cutShort(2, { ...NONE, at_cap: true });
    const s = aiWithheldSummary(c, 4);
    expect(s.startsWith(pagesReadSentence(c))).toBe(true);
    for (const r of Object.keys(AI_WAITING) as WithheldReason[]) {
      if (r !== 'too_few_pages_read') expect(s).not.toContain(AI_WAITING[r]);
    }
  });

  it('keeps the sentence an unmeasured part gives beside it', () => {
    const { c } = cutShort(1, { ...NONE, site_stopped: true }, [
      'too_few_pages_read',
      'readable_unmeasured',
    ]);
    c.ai_readability!.components.readable = {
      score: null,
      max: 30,
      heuristic: false,
      range: { min: 0, max: 30 },
    };
    const s = aiWithheldSummary(c, 4);
    expect(s.startsWith(pagesReadSentence(c))).toBe(true);
    expect(s).toContain('This audit did not measure the JavaScript comparison');
  });

  it('is what the result view shows on the AI grade card', () => {
    const { d, c } = cutShort(4, { ...NONE, time_ran_out: true });
    const ai = resultView(d, c.id, { map: null }).grades[1];
    expect(ai).toMatchObject({ withheld: true, letter: null, score: null });
    expect(ai.summary.startsWith(pagesReadSentence(c))).toBe(true);
  });
});

describe('the public report', () => {
  it('freezes the same sentence into the snapshot at mint', () => {
    const { d, c } = cutShort(4, { ...NONE, site_stopped: true });
    const snap = buildPublicSnapshot(d, c.id, '2026-12-07T15:00:00Z');
    const ai = snap.grades[1]!;
    expect(ai).toMatchObject({ withheld: true, letter: null });
    expect(ai.summary.startsWith(pagesReadSentence(c))).toBe(true);
  });
});

describe('/nojs', () => {
  it('says the letter is withheld for it, beside what Readable measured', () => {
    const { d, c } = cutShort(4, { ...NONE, site_stopped: true });
    expect(c.without_js).not.toBeNull();
    expect(nojsView(d, c.id).headline.body).toContain(pagesReadSentence(c));
  });

  it('says the same where no site-wide share was recorded', () => {
    const { d, c } = cutShort(0, { ...NONE, site_stopped: true });
    c.without_js = null;
    expect(nojsView(d, c.id).headline.body).toContain(pagesReadSentence(c));
  });

  it('says nothing of it on a check whose letter is not withheld for it', () => {
    const d = fixture('bad-site');
    const c = findCheck(d, CHECKS.badFirstAudit);
    expect(nojsView(d, c.id).headline.body).not.toContain('cut short');
  });
});

describe('fix effects', () => {
  // On a crawl cut short, Technical SEO is refused too, so every fix's Technical SEO effect waits on
  // grade_refused. An AI-section fix is headed by its AI effect; any other by Technical SEO's.
  const fix = (pending: string[], section = 'crawler_access') =>
    ({
      type: section === 'structure' ? 'orphan_page' : 'robots_txt_blocks_crawler',
      section,
      affected_pages: 1,
      last_state: 'detected',
      effect: {
        estimate: true,
        technical_seo: null,
        technical_seo_pending_on: ['grade_refused'],
        ai_readability: null,
        ai_readability_pending_on: pending,
      },
    }) as unknown as Fix;

  it('waits on it with its own sentence, which names the floor from the engine’s constant', () => {
    expect(AI_WAITING.too_few_pages_read).toContain(numberWord(MIN_GRADEABLE_PAGES));
    expect(effectHeadline(fix(['too_few_pages_read']), [])).toMatchObject({
      kind: 'waiting',
      sentence: AI_WAITING.too_few_pages_read,
    });
  });

  it('outranks an unmeasured part co-pending, which alone would say nothing of AI', () => {
    const both = fix(['readable_unmeasured', 'too_few_pages_read']);
    expect(aiUnmeasured(both)).toBe(false);
    expect(effectHeadline(both, [])).toMatchObject({
      kind: 'waiting',
      sentence: AI_WAITING.too_few_pages_read,
    });
    expect(aiUnmeasured(fix(['readable_unmeasured']))).toBe(true);
  });

  it('leaves a structure fix headed as Technical SEO not estimated, as on any refused check', () => {
    expect(effectHeadline(fix(['too_few_pages_read'], 'structure'), [])).toEqual({
      kind: 'seo_not_estimated',
    });
  });
});

describe('help: how grades are calculated', () => {
  it('lists it among the reasons the AI grade is withheld, with either formula', () => {
    for (const aiLetter of [false, true]) {
      const a = helpArticles({ aiLetter }).find((x) => x.slug === 'how-grades-are-calculated')!;
      expect(JSON.stringify(a), `aiLetter ${aiLetter}`).toContain(AI_WAITING.too_few_pages_read);
    }
  });
});
