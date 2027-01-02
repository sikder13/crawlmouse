/**
 * Home's example audit and the Product page show one check (bad-site …001, example-outfitter.com), so
 * they show one AI readability figure (CTO note 083): the engine's grade version 2.3.0 `aiLetter`
 * over the stored parts, as Product shows it. Before, Home read the stored 2.0.0 grade (D 41) while
 * Product showed F 38 for the same check.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { homePage } from '../../../components/v2/screens/home/home-page';
import { HomeScreen } from '../../../components/v2/screens/home/HomeScreen';
import { ALL_SHOWN } from '../features';
import { findCheck, fixture } from '../fixtures';
import { wholeScore } from '../letters';
import { stateAt } from '../progress';
import { CHECKS, recording } from '../recordings';
import { homeView } from './home';
import { mapDrawing } from './map';
import { exampleAiGrade } from './example-ai';
import { exampleAiLetter, productView } from './product';

vi.mock('server-only', () => ({}));

const d = fixture('bad-site');
const check = findCheck(d, CHECKS.badFirstAudit);
const end = stateAt(recording('bad-site').events, Infinity);
const home = homeView(d, CHECKS.badFirstAudit, { map: mapDrawing('bad-site'), end });
const homeGrade = (label: string) => home.example.grades.find((g) => g.label === label);
const ai = homeGrade('AI readability')!;
const product = productView(
  { billing: true, agencySales: true, accountDoor: true, checksPublic: true },
  ALL_SHOWN,
);

describe('Home’s example AI readability grade', () => {
  it('is 38 (38.75), F, worked out by hand from the stored Access, Readable and Signals', () => {
    // Independent of the engine: 12 + 9 + 10 of 40 + 30 + 10, scaled to 100; F is below 60.
    const c = check.ai_readability!.components;
    expect([c.access.score, c.readable.score, c.signals.score]).toEqual([12, 9, 10]);
    expect([c.access.max, c.readable.max, c.signals.max]).toEqual([40, 30, 10]);
    expect({ letter: ai.letter, score: ai.score }).toEqual({ letter: 'F', score: 38 });
    expect(ai.tone).toBe('bad');
  });

  it('is the engine’s aiLetter over the stored parts, not the stored 2.0.0 grade', () => {
    const own = exampleAiLetter(check.ai_readability!);
    expect({ letter: ai.letter, score: ai.score }).toEqual({
      letter: own.letter,
      score: own.score,
    });
    // The stored grade is a different figure, so reading it again would fail here.
    expect(check.ai_readability!.total).not.toBe(own.score);
  });

  it('is the figure the Product page shows for the same check', () => {
    expect(product.grade.ai).not.toBeNull();
    expect({ letter: ai.letter, score: ai.score }).toEqual({
      letter: product.grade.ai!.letter,
      score: product.grade.ai!.score,
    });
  });

  it('records what the 2.3.0 letter is from, and that the content checks are not in it', () => {
    expect(ai.basis).toBe(
      'From crawler access, what a reader gets without JavaScript and AI signals. The content checks are not yet in the score.',
    );
  });
});

describe('Home’s example Technical SEO grade', () => {
  it('is B 79, as Product shows it', () => {
    const t = homeGrade('Technical SEO')!;
    expect({ letter: t.letter, score: t.score }).toEqual({ letter: 'B', score: 79 });
    expect({ letter: t.letter, score: t.score }).toEqual(product.grade.technical);
  });
});

// The live "/" renders LiveHome -> homePage() -> homeStory() -> HomeScreen, not homeView (QA note 099):
// the figure is read on that path, from the rendered page.
describe('the AI readability grade on the page "/" renders', () => {
  const page = homePage(ALL_SHOWN);
  const words = renderToStaticMarkup(createElement(HomeScreen, page))
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ');

  it('is F · 38 in the story HomeScreen draws', () => {
    expect({ letter: page.story.ai.letter, total: page.story.ai.total }).toEqual({
      letter: 'F',
      total: 38,
    });
  });

  it('reads F · 38 in the rendered page, and never the stored D · 41', () => {
    expect(words).toContain('F · 38');
    expect(words).not.toMatch(/D · 41\b/);
    expect(words).not.toMatch(/· 41\b/);
  });
});

// CTO note 100: Home's parts are the scored parts, as Product shows them, so the bars cannot add up to a
// figure the page does not show (the four stored parts summed to the old 41).
describe('the AI parts on the page "/" renders', () => {
  const page = homePage(ALL_SHOWN);
  const html = renderToStaticMarkup(createElement(HomeScreen, page));
  const words = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  const stored = check.ai_readability!;
  const grade = exampleAiGrade(stored);
  const LABEL = {
    access: 'Access',
    readable: 'Readable',
    quotable: 'Quotable',
    signals: 'Signals',
  };
  const keys = ['access', 'readable', 'quotable', 'signals'] as const;
  const scored = keys.filter((k) => Object.hasOwn(grade.total_from ?? {}, k));
  const left = keys.filter((k) => !scored.includes(k));

  it('the shared grade is from Access, Readable and Signals; Quotable is not in it', () => {
    expect(scored).toEqual(['access', 'readable', 'signals']);
    expect(left).toEqual(['quotable']);
  });

  it('draws the scored parts with their stored figures, and no figure for the part left out', () => {
    expect(page.story.ai.parts.map((p) => p.label)).toEqual(scored.map((k) => LABEL[k]));
    for (const k of scored) {
      const c = stored.components[k];
      expect(words).toContain(`${LABEL[k]} ${c.score}/${c.max}`);
    }
    for (const k of left) {
      const c = stored.components[k];
      expect(words).not.toContain(`${LABEL[k]} ${c.score}/${c.max}`);
      expect(words).toContain(`${LABEL[k]} · not yet in the score`);
    }
  });

  it('draws one bar per scored part, sized on its maximum', () => {
    const maxes = scored.map((k) => `${stored.components[k].max}fr`).join(' ');
    expect(html).toContain(`grid-template-columns:${maxes}`);
  });

  it('shows the grade the shared source gives, and the parts drawn add up to it', () => {
    expect(words).toContain(`AI readability ${grade.grade} · ${wholeScore(grade.total!)}`);
    const got = page.story.ai.parts.reduce((n, p) => n + p.score, 0);
    const outOf = page.story.ai.parts.reduce((n, p) => n + p.max, 0);
    expect((got / outOf) * 100).toBe(grade.total);
  });
});
