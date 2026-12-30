/**
 * The note stays inside the plot, clear of the axis labels, the lines and the marker (#742). The
 * note's extent is computed from what the chart draws, at 0.6 em a character of its 11px lettering.
 */
import { describe, expect, it } from 'vitest';
import { JSDOM } from 'jsdom';
import { renderToStaticMarkup } from 'react-dom/server';
import { GradeHistory, type GradeHistoryProps } from './GradeHistory';

type Values = readonly (number | null)[];

const NOTE = 'AI readability · 96 since the first audit';
/** The plot's left edge, and the right edge of the drawing. */
const PLOT_LEFT = 40;
const DRAWING_RIGHT = 640;
const num = (el: Element, name: string) => Number(el.getAttribute(name));

function draw(
  seo: Values,
  ai: Values,
  { text = NOTE, marker = null }: { text?: string; marker?: GradeHistoryProps['marker'] } = {},
) {
  const days = seo.map((_, i) => `${20 + i} Oct`);
  const d = new JSDOM(
    renderToStaticMarkup(
      <GradeHistory
        fitOnPhone
        label="site"
        labels={days}
        dates={days}
        series={[
          { name: 'Technical SEO', values: seo },
          { name: 'AI readability', values: ai, dashed: true },
        ]}
        caption="Two grades"
        note={{ series: 1, text }}
        marker={marker}
      />,
    ),
  ).window.document;
  const svg = d.querySelector('svg[data-v2-chart]')!;
  const find = (words: string) =>
    [...svg.querySelectorAll('text')].find((t) => t.textContent === words)!;
  return { d, svg, find, note: find(text) };
}

/** A drawn text's box in viewBox units. */
function box(t: Element) {
  const width = t.textContent!.length * 0.6 * 11;
  const x = num(t, 'x');
  const left = t.getAttribute('text-anchor') === 'end' ? x - width : x;
  return { left, right: left + width, top: num(t, 'y') - 9, bottom: num(t, 'y') + 3 };
}

/** The heights of every drawn line at points across a box's width. */
function lineHeights(svg: Element, b: ReturnType<typeof box>) {
  const out: number[] = [];
  for (const line of svg.querySelectorAll('polyline')) {
    const points = line
      .getAttribute('points')!
      .split(' ')
      .map((p) => p.split(',').map(Number) as [number, number]);
    for (let i = 1; i < points.length; i++) {
      const [[xa, ya], [xb, yb]] = [points[i - 1]!, points[i]!];
      for (let x = Math.ceil(b.left); x <= b.right; x++) {
        if (x >= xa && x <= xb) out.push(ya + ((x - xa) / (xb - xa)) * (yb - ya));
      }
    }
  }
  return out;
}

function expectClear({ svg, note }: ReturnType<typeof draw>) {
  const b = box(note);
  expect(b.left).toBeGreaterThanOrEqual(PLOT_LEFT);
  expect(b.right).toBeLessThanOrEqual(DRAWING_RIGHT);
  expect(b.top).toBeGreaterThanOrEqual(0);
  const heights = lineHeights(svg, b);
  expect(heights.length).toBeGreaterThan(0);
  expect(heights.filter((h) => h > b.top && h < b.bottom)).toEqual([]);
  return b;
}

describe('the grades chart note (#742)', () => {
  it.each([
    ['the withheld dashboard’s scores', [91, 91], [89, 89]],
    ['the note’s line on top', [80, 80], [96, 96]],
    ['a full score', [100, 100], [100, 100]],
    ['the lines crossing', [60, 100], [96, 96]],
    ['a score of zero', [50, 50], [0, 0]],
  ] as const)('two checks, %s: starts inside the plot, clear of both lines', (_, seo, ai) => {
    const chart = draw(seo, ai);
    expect(chart.note.getAttribute('text-anchor')).toBe('start');
    expect(num(chart.note, 'x')).toBe(48);
    expectClear(chart);
  });

  it('goes under its line when the other line is just above it, and over it when nothing is', () => {
    const lineAt = (score: number) => 20 + (100 - score) * 1.6;
    expect(num(draw([91, 91], [89, 89]).note, 'y')).toBeGreaterThan(lineAt(89));
    expect(num(draw([60, 60], [89, 89]).note, 'y')).toBeLessThan(lineAt(89));
  });

  it('three checks: a note too long for the room before the second check moves inside the plot', () => {
    const text = `${NOTE}, on every page we read`;
    const chart = draw([91, 91, 92], [89, 89, 70], { text });
    expect(chart.note.getAttribute('text-anchor')).toBe('start');
    expectClear(chart);
  });

  it.each([
    ['three checks, where it fits', [79, 79, 80], [41, 41, 22], 323],
    ['six checks', [79, 79, 80, 80, 80, 79], [41, 41, 41, 41, 41, 22], 500],
  ] as const)('%s: keeps its placement', (_, seo, ai, x) => {
    const { note } = draw(seo, ai);
    expect(note.getAttribute('text-anchor')).toBe('end');
    expect(num(note, 'x')).toBeCloseTo(x);
    expect(num(note, 'y')).toBeCloseTo(20 + (100 - 41) * 1.6 - 5);
  });

  it('ten checks, where it fits: keeps its placement', () => {
    const chart = draw(
      [79, 79, 80, 80, 80, 79, 79, 80, 80, 79],
      [41, 41, 41, 41, 41, 41, 41, 41, 41, 22],
    );
    expect(chart.note.getAttribute('text-anchor')).toBe('end');
    // The second-to-last of ten checks is at 40 + (8 * 590) / 9; the note ends 12 before it.
    expect(num(chart.note, 'x')).toBeCloseTo(40 + (8 * 590) / 9 - 12);
    expect(num(chart.note, 'y')).toBeCloseTo(20 + (100 - 41) * 1.6 - 5);
    expectClear(chart);
  });

  it('keeps a moved note off a marker’s square and its words', () => {
    // Over its line the technical line is in the way, and under it the marker's words are.
    const words = 'Claude-SearchBot and ClaudeBot blocked · 88';
    const chart = draw([91, 91, 91], [89, 88, 88], {
      text: `${NOTE}, on every page we read`,
      marker: { series: 1, index: 1, text: words },
    });
    const b = expectClear(chart);
    const w = box(chart.find(words));
    expect(b.left < w.right && w.left < b.right, 'side by side').toBe(true);
    expect(b.top >= w.bottom || b.bottom <= w.top).toBe(true);
    const square = chart.svg.querySelector('rect')!;
    const top = num(square, 'y');
    const beside = b.right <= num(square, 'x') || b.left >= num(square, 'x') + 8;
    expect(beside || b.top >= top + 8 || b.bottom <= top).toBe(true);
  });

  it('keeps the note’s words in the phone list and in the table’s caption', () => {
    const { d } = draw([91, 91], [89, 89]);
    expect([...d.querySelectorAll('ul li')].map((li) => li.textContent)).toEqual([NOTE]);
    expect(d.querySelector('caption')!.textContent).toBe(`Two grades. ${NOTE}`);
  });
});
