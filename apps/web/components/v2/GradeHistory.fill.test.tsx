/**
 * The grades chart that fills its card (issue #647, the proof report): its size rules, read from the
 * stylesheet, and its labels measured at a phone's width at a stated bound for the mono face, 0.62 em.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { GradeHistory } from './GradeHistory';

const sheet = (name: string) => readFileSync(join(__dirname, name), 'utf8');
const css = sheet('GradeHistory.module.css');
const rule = (from: string, selector: string) => {
  const at = from.indexOf(`\n${selector} {`);
  expect(at, selector).toBeGreaterThan(-1);
  return from.slice(at, from.indexOf('}', at));
};

const draw = (n: number) => {
  const labels = Array.from({ length: n }, (_, i) => `${(i % 28) + 1} Dec`);
  return new JSDOM(
    renderToStaticMarkup(
      <GradeHistory
        label="Grades"
        labels={labels}
        dates={labels}
        caption="Two grades"
        series={[
          { name: 'Technical SEO', values: labels.map(() => 80) },
          {
            name: 'AI readability',
            values: labels.map((_, i) => (i === 1 ? null : 70)),
            dashed: true,
          },
        ]}
        fill
      />,
    ),
  ).window.document;
};

describe('the chart that fills its card', () => {
  it('is as wide as its card’s content, and at least 180px tall at every width', () => {
    const plot = rule(css, '.fillPlot');
    expect(plot).toMatch(/width: 100%/);
    expect(Number(plot.match(/height: (\d+)px/)![1])).toBeGreaterThanOrEqual(180);
    expect(css.match(/\.fillPlot \{/g)).toHaveLength(1); // no other width gives it another size
    const svg = draw(6).querySelector('svg')!;
    expect(svg.getAttribute('preserveAspectRatio')).toBe('none');
    expect(css).toMatch(/\.fillPlot :is\(line, polyline\) \{\s*vector-effect: non-scaling-stroke;/);
  });

  it('letters its axes at the tables’ small size, as text the stretch does not reach', () => {
    const size = /font-size: (var\(--v2-text-[a-z]+\))/;
    const table = rule(sheet('Table.module.css'), '\n.table th').match(size)![1];
    expect(rule(css, '.filled').match(size)![1]).toBe(table);
    expect(draw(6).querySelectorAll('svg text')).toHaveLength(0);
    const fill = css.slice(css.indexOf('.filled {'), css.indexOf('.phoneNotes {'));
    expect(fill.match(/font-size:/g)).toHaveLength(1);
  });

  it('keeps the first line solid and the second dashed, broken where a grade is missing', () => {
    const lines = [...draw(6).querySelectorAll('polyline')];
    expect(lines.map((l) => l.getAttribute('stroke-dasharray'))).toEqual([null, '4 3', '4 3']);
  });

  it('does not scroll, and leaves every date in the table', () => {
    const d = draw(20);
    expect(d.querySelector('[data-v2-scroll-region]')).toBeNull();
    expect(d.querySelectorAll('tbody tr')).toHaveLength(20);
  });

  it.each([2, 6, 8, 9, 15, 31])('with %i checks no label meets the next at 390px', (n) => {
    // The page's and the card's 16px sides and hairline, then the ticks' column and its gap.
    const char = 0.62 * 13;
    const plot = 390 - 2 * (16 + 1 + 16) - 3 * char - 8;
    const width = 3 * char; // "Dec", under its day
    const spans = [...draw(n).querySelectorAll('[data-v2-chart-fill] > div:last-child span')].map(
      (s) => {
        const x = (parseFloat(s.getAttribute('style')!.replace('left:', '')) / 100) * plot;
        const end = s.getAttribute('data-v2-end');
        const left = end === 'start' ? x : end === 'end' ? x - width : x - width / 2;
        return [left, left + width] as const;
      },
    );
    expect(spans.length).toBeGreaterThan(1);
    expect(spans.at(-1)![1]).toBeCloseTo(plot);
    for (const [i, s] of spans.entries())
      if (i > 0) expect(s[0]).toBeGreaterThan(spans[i - 1]![1] + 2);
  });
});
