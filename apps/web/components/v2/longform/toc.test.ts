import { describe, expect, it } from 'vitest';
import { slug, tocOf } from './toc';

describe('slug', () => {
  it.each([
    ['Who we are (data controller)', 'who-we-are-data-controller'],
    ['Crawl only what you’re allowed to', 'crawl-only-what-youre-allowed-to'],
    ["Don't", 'dont'],
    ['1. The agreement', '1-the-agreement'],
    ['Café & Crème', 'cafe-creme'],
    ['  --Edges--  ', 'edges'],
  ])('%s is #%s', (text, id) => {
    expect(slug(text)).toBe(id);
  });
});

describe('tocOf', () => {
  it('lists each heading in order with its id', () => {
    expect(tocOf(['Data we collect', 'Your rights'])).toEqual([
      { id: 'data-we-collect', text: 'Data we collect' },
      { id: 'your-rights', text: 'Your rights' },
    ]);
  });

  it('gives a repeated heading the next free id, and an empty one a name', () => {
    expect(tocOf(['Changes', 'Changes', 'Changes', '!!', '??']).map((e) => e.id)).toEqual([
      'changes',
      'changes-2',
      'changes-3',
      'section',
      'section-2',
    ]);
  });
});
