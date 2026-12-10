/**
 * CC-39 F3: on the anonymous result, the fixes table sits in the left track of a two-track grid with
 * the Pro panel in the right one. A fix title holding a long URL (one unbreakable token as wide as
 * the track) made the table wider than its track, so the scroll region clipped the last column
 * ("Open" read "Ope") under the panel's edge. The title cell now breaks anywhere and the action
 * cell keeps its button on one line, so a long URL no longer sets the table's min-content width.
 * Both rules hold only in the two-track layout, above the phone query (ruling 7): on a phone the table
 * is one track and keeps its ordinary word wrapping.
 *
 * This reads the rule and the markup it keys on; it does not measure layout. The geometry check is
 * the lead's, on a live result with long-URL titles (CC-39 report-D3.md).
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { JSDOM } from 'jsdom';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ResultScreen } from '../../components/v2/screens/result/ResultScreen';
import { RESULT_PREVIEWS } from '../../app/(v2-preview)/v2-preview/_preview/screens';

const CSS = readFileSync(
  resolve(__dirname, '../../components/v2/screens/result/ResultScreen.module.css'),
  'utf8',
);

/**
 * Every style rule with the at-rule conditions it sits under ('' at top level), read by brace depth.
 * Comments are dropped first, so a brace in a comment does not move the depth.
 */
function rules(css: string): { media: string; selector: string; body: string }[] {
  const src = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const out: { media: string; selector: string; body: string }[] = [];
  const stack: string[] = [];
  let start = 0;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (ch === '{') {
      const head = src.slice(start, i).trim();
      if (head.startsWith('@')) {
        stack.push(head);
        start = i + 1;
      } else {
        const end = src.indexOf('}', i);
        out.push({ media: stack.join(' '), selector: head, body: src.slice(i + 1, end) });
        i = end;
        start = end + 1;
      }
    } else if (ch === '}') {
      stack.pop();
      start = i + 1;
    }
  }
  return out;
}

/** The rules on a cell of the fixes table that declare `property: value`, wherever they sit. */
const cellRules = (property: string, value: string) =>
  rules(CSS).filter(
    (r) =>
      /\.fixes\b[^,]*\btd\b/.test(r.selector) &&
      new RegExp(`(^|;|\\s)${property}:\\s*${value}\\s*(;|$)`).test(r.body),
  );

describe('the result’s fixes table beside the Pro panel (CC-39 F3)', () => {
  // Ruling 7: on the phone the table is one track under the Pro panel, and these two rules there
  // squeezed the title column until words split ("collection / s"). They hold only where the
  // panel sits beside the table, the two-track layout above the phone query (max-width 760px).
  const TWO_TRACK = '@media (min-width: 761px)';

  it('breaks a fix title anywhere only in the two-track layout', () => {
    const found = cellRules('overflow-wrap', 'anywhere');
    expect(found.map((r) => r.selector)).toContain('.fixes td:nth-child(2)');
    for (const r of found) expect(r.media, r.selector).toBe(TWO_TRACK);
  });

  it('keeps the action on one line only in the two-track layout', () => {
    const found = cellRules('white-space', 'nowrap');
    expect(found.map((r) => r.selector)).toContain('.fixes td:last-child');
    for (const r of found) expect(r.media, r.selector).toBe(TWO_TRACK);
  });

  it('reads a rule’s query, so the check can see a rule outside it (the reader is live)', () => {
    const sample = rules(
      '.fixes td:first-child { overflow-wrap: anywhere; }\n' +
        '@media (max-width: 760px) { .a { color: red; } .fixes td:last-child { white-space: nowrap; } }\n' +
        '/* { */ @media (min-width: 761px) { .fixes td { overflow-wrap: anywhere; } }',
    );
    expect(sample.map((r) => [r.media, r.selector])).toEqual([
      ['', '.fixes td:first-child'],
      ['@media (max-width: 760px)', '.a'],
      ['@media (max-width: 760px)', '.fixes td:last-child'],
      ['@media (min-width: 761px)', '.fixes td'],
    ]);
  });

  it('puts the rank first, the fix title second and the action last, with the Pro panel beside the card', () => {
    const base = RESULT_PREVIEWS['bad-site']();
    const doc = new JSDOM(renderToStaticMarkup(<ResultScreen data={base} />)).window.document;
    const card = [...doc.querySelectorAll('section')].find((s) =>
      [...s.classList].some((c) => /^_fixes_/.test(c)),
    )!;
    // d1/092: the Pro panel is the fixes card's sibling in the two-track row, not inside it.
    expect(card.parentElement!.querySelector(':scope > [id="pro"]')).not.toBeNull();
    const rows = [...card.querySelectorAll('tbody tr')];
    expect(rows).toHaveLength(base.fixes!.rows.length);
    rows.forEach((tr, i) => {
      const cells = tr.querySelectorAll('td');
      expect(cells[0]!.textContent).toMatch(/^\d+(–\d+)?$/);
      expect(cells[1]!.textContent).toContain(base.fixes!.rows[i]!.title);
      expect(cells[cells.length - 1]!.querySelector('a')?.textContent).toMatch(
        /^(Open|See with Pro)$/,
      );
    });
  });
});

describe('the fixes table on a phone (d1/092, 760px and below)', () => {
  // The Effort column made five columns wider than a 390px card, and "Open" sat past its edge
  // (measured: table 443px in a 350px card, all six actions outside). 092 stacks each row instead.
  const PHONE = '@media (max-width: 760px)';
  const at = (selector: string) =>
    rules(CSS).find((r) => r.media === PHONE && r.selector === selector)?.body ?? '';

  it('hides the header row and lays each fix row out as a three-column grid', () => {
    expect(at('.fixes thead')).toMatch(/display:\s*none/);
    expect(at('.fixes tr')).toMatch(/display:\s*grid/);
    expect(at('.fixes tr')).toMatch(/grid-template-columns:\s*26px minmax\(0, 1fr\) auto/);
  });

  it('puts the action, the fifth cell, in the right column beside the effect and effort', () => {
    const base = RESULT_PREVIEWS['bad-site']();
    const doc = new JSDOM(renderToStaticMarkup(<ResultScreen data={base} />)).window.document;
    const row = doc.querySelector('section[class*="_fixes_"] tbody tr')!;
    expect(row.querySelectorAll('td')).toHaveLength(5);
    expect(row.querySelectorAll('td')[4]!.querySelector('a')).not.toBeNull();
    expect(at('.fixes table td:nth-child(5)')).toMatch(/grid-column:\s*3/);
    expect(at('.fixes table td:nth-child(2)')).toMatch(/grid-column:\s*2 \/ 4/);
  });

  it('resets the cell padding and border under `table`, so it outranks the Table component’s `.table td`', () => {
    const body = at('.fixes table td');
    expect(body).toMatch(/padding:\s*0/);
    expect(body).toMatch(/border:\s*0/);
  });
});
