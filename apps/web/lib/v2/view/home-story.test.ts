import { describe, expect, it } from 'vitest';
import { ALL_SHOWN, type Features } from '../features';
import { fixture } from '../fixtures';
import { CHECKS } from '../recordings';
import { homeStory } from './home-story';
import { verdictCell } from '../../../components/v2/screens/home/verdict-cell';

const NOW = '2026-11-02T12:00:00Z';
const d = fixture('bad-site');
const story = (f: Features = ALL_SHOWN) => homeStory(d, CHECKS.badFirstAudit, NOW, f, verdictCell);
const check = d.checks.find((c) => c.id === CHECKS.badFirstAudit)!;

describe('homeStory: the Home example read from the check', () => {
  it('takes its counts from the check rows, not from the page', () => {
    const s = story();
    expect([s.domain, s.pages, s.links, s.orphans, s.clock, s.pagesSampled]).toEqual([
      'example-outfitter.com',
      check.coverage!.pages_crawled,
      check.structure!.internal_links,
      check.structure!.orphan_pages,
      '2:11',
      check.coverage!.pages_sampled,
    ]);
    expect([s.seo.letter, s.seo.score]).toEqual([
      check.technical_seo!.grade,
      check.technical_seo!.score,
    ]);
  });

  it('lists every crawler of the check once, in its group, with one cell per template', () => {
    const s = story();
    const uas = s.groups.flatMap((g) => g.rows.map((r) => r.ua));
    expect([...uas].sort()).toEqual(check.crawlers.map((c) => c.ua).sort());
    for (const g of s.groups) {
      for (const r of g.rows) expect(r.cells).toHaveLength(check.coverage!.templates.length);
    }
  });

  it('counts AI search crawlers that get nothing from their verdicts', () => {
    const search = check.crawlers.filter((c) => c.group === 'ai_search');
    const nothing = search.filter((c) => c.verdict !== 'allowed' && c.verdict !== 'allowed_thin');
    expect(story().aiSearchNothing).toMatchObject({ count: nothing.length, of: search.length });
  });

  it('ranks the fix shown first among the fixes open at the check', () => {
    const s = story();
    expect(s.fix.rank).toBe(1);
    expect(s.fix.title).toBe('Let GPTBot and PerplexityBot through Cloudflare');
    expect(s.fix.of).toBe(13);
    expect(s.fix.aiEffect).toBe(24);
  });

  it('the proof card counts AI crawlers that read the text, from the verdicts', () => {
    const ai = check.crawlers.filter((c) => c.group !== 'search_engine');
    const reads = ai.filter((c) => c.verdict === 'allowed' || c.verdict === 'allowed_thin');
    expect([story().proof.read, story().proof.of]).toEqual([reads.length, ai.length]);
  });

  it('nojs hidden: no thin row, no text column, no empty-page count', () => {
    const s = story({ ...ALL_SHOWN, nojs: false });
    const rows = s.groups.flatMap((g) => g.rows);
    expect(rows.some((r) => r.cells.some((c) => c.tone === 'thin'))).toBe(false);
    expect(rows.every((r) => r.text === null)).toBe(true);
    expect(s.emptyPages).toBeNull();
  });

  it('nojs coming: the text-drop watch rule carries the mark, and no other rule does', () => {
    const marked = (f: Features) =>
      story(f)
        .watch.rules.filter((r) => r.soon)
        .map((r) => r.label);
    expect(marked({ ...ALL_SHOWN, coming: ['nojs'] })).toEqual([
      'Text without JavaScript drops more than 10 points',
    ]);
    expect(marked(ALL_SHOWN)).toEqual([]);
    expect(marked({ ...ALL_SHOWN, coming: ['ai_letter'] })).toEqual([]);
  });

  it('ai_letter coming: the parts stay, the letter is marked; hidden: flagged hidden', () => {
    const soon = story({ ...ALL_SHOWN, coming: ['ai_letter'] });
    // The parts the letter is from (CTO note 100): three, and Quotable named as not in the score.
    expect([soon.ai.soon, soon.ai.hidden, soon.ai.parts.length]).toEqual([true, false, 3]);
    expect(soon.ai.notInScore).toEqual(['Quotable · not yet in the score']);
    const hidden = story({ ...ALL_SHOWN, ai_letter: false });
    expect(hidden.ai.hidden).toBe(true);
  });
});
