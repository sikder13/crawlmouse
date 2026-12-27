/** Issue #588: the approved wording, word for word. */
import { describe, expect, it } from 'vitest';
import { IN_LINE_COPY } from './in-line';

const said = (m: { title: string; lead: string }) => `${m.title} ${m.lead}`;

describe('IN_LINE_COPY', () => {
  it('behind another: says the number on all three places', () => {
    expect(IN_LINE_COPY.row(3)).toBe('In line, number 3');
    expect(said(IN_LINE_COPY.message('shop.example', false, 3))).toBe(
      'Your check of shop.example is number 3 in line. It starts by itself when a place opens.',
    );
    expect(said(IN_LINE_COPY.message('shop.example', true, 3))).toBe(
      'Your re-check of shop.example is number 3 in line. It starts by itself when a place opens.',
    );
    expect(IN_LINE_COPY.site(3)).toBe(
      'In line, number 3. At most four large audits run at once. This one starts by itself when its turn comes, and large audits usually take 20 to 60 minutes each.',
    );
  });

  it('the next to start: the same sentence on all three, and never "number 1"', () => {
    const all = [
      IN_LINE_COPY.row(1),
      said(IN_LINE_COPY.message('shop.example', false, 1)),
      said(IN_LINE_COPY.message('shop.example', true, 1)),
      IN_LINE_COPY.site(1),
    ];
    expect(new Set(all)).toEqual(
      new Set(['Next in line. It starts as soon as a running audit finishes.']),
    );
  });
});
