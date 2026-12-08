/**
 * Home's example audit and the Product page show one check (bad-site …001, example-outfitter.com), so
 * they show one AI readability figure (CTO note 083): the engine's grade version 2.3.0 `aiLetter`
 * over the stored parts, as Product shows it. Before, Home read the stored 2.0.0 grade (D 41) while
 * Product showed F 38.75 for the same check.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { homePage } from '../../../components/v2/screens/home/home-page';
import { HomeScreen } from '../../../components/v2/screens/home/HomeScreen';
import { ALL_SHOWN } from '../features';
import { findCheck, fixture } from '../fixtures';
import { stateAt } from '../progress';
import { CHECKS, recording } from '../recordings';
import { homeView } from './home';
import { mapDrawing } from './map';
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
  it('is 38.75, F, worked out by hand from the stored Access, Readable and Signals', () => {
    // Independent of the engine: 12 + 9 + 10 of 40 + 30 + 10, scaled to 100; F is below 60.
    const c = check.ai_readability!.components;
    expect([c.access.score, c.readable.score, c.signals.score]).toEqual([12, 9, 10]);
    expect([c.access.max, c.readable.max, c.signals.max]).toEqual([40, 30, 10]);
    expect({ letter: ai.letter, score: ai.score }).toEqual({ letter: 'F', score: 38.75 });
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

  it('is F · 38.75 in the story HomeScreen draws', () => {
    expect({ letter: page.story.ai.letter, total: page.story.ai.total }).toEqual({
      letter: 'F',
      total: 38.75,
    });
  });

  it('reads F · 38.75 in the rendered page, and never the stored D · 41', () => {
    expect(words).toContain('F · 38.75');
    expect(words).not.toMatch(/D · 41\b/);
    expect(words).not.toMatch(/· 41\b/);
  });
});
