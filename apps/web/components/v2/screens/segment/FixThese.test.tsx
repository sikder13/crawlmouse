import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { JSDOM } from 'jsdom';
import { FixThese } from './SegmentParts';
import type { SectionFixesView } from '../../../../lib/v2/view/segment/fixes';

const pro = (key: string, points: string) => ({
  key,
  title: `Fix ${key}`,
  scope: null,
  points,
  recommendations: [],
  count: 1,
});

const fixes = {
  summary: '2 on Pro',
  open: [],
  pro: [pro('a', '+2 SEO'), pro('b', '+1 Technical SEO; AI effect estimated after fixes 1 and 2')],
  proCount: 2,
  openElsewhere: [],
  recheck: 'Mark done and re-check now',
} as unknown as SectionFixesView;

describe('FixThese, a Pro row’s effect (D1 note 189, 183.2)', () => {
  const doc = new JSDOM(
    renderToStaticMarkup(
      <FixThese fixes={fixes} asks={{ offerHref: '/pricing', recheckHrefs: {}, emailHrefs: {} }} />,
    ),
  ).window.document;
  const gains = [...doc.querySelectorAll('[data-v2-pro-fix] > span:nth-child(3)')];

  it('sets a bare figure in the data face and a sentence in the text face', () => {
    expect(gains.map((g) => g.textContent)).toEqual([
      '+2 SEO',
      '+1 Technical SEO; AI effect estimated after fixes 1 and 2',
    ]);
    const classes = gains.map((g) => g.className.split(/\s+/).filter(Boolean).length);
    expect(classes).toEqual([2, 1]);
  });

  it('keeps each Pro row’s offer', () => {
    const offers = [...doc.querySelectorAll('[data-v2-pro-fix] a')].map((a) =>
      a.getAttribute('href'),
    );
    expect(offers).toEqual(['/pricing', '/pricing']);
  });
});

describe('FixThese, an open row’s effect (note 189 applied to open rows)', () => {
  const open = (number: number, points: string, unit: string) => ({
    id: `o${number}`,
    number,
    title: `Open fix ${number}`,
    points,
    unit,
    effort: null,
    recommendation: { kind: 'confirmed_defect', label: 'confirmed defect' },
    paragraph: [],
    packet: null,
    handoff: null,
    prompt: null,
    notWritten: null,
  });
  const view = {
    ...fixes,
    open: [open(1, '+4', 'SEO'), open(2, '+24', 'AI readability, estimated')],
    pro: [],
    proCount: 0,
  } as unknown as SectionFixesView;
  const doc = new JSDOM(
    renderToStaticMarkup(
      <FixThese fixes={view} asks={{ offerHref: '/pricing', recheckHrefs: {}, emailHrefs: {} }} />,
    ),
  ).window.document;

  it('sets "+4 SEO" in the data face and "+24 AI readability, estimated" in the text face', () => {
    const points = [...doc.querySelectorAll('[data-v2-open-fix] b')];
    expect(points.map((b) => b.textContent)).toEqual(['+4 SEO', '+24 AI readability, estimated']);
    expect(points.map((b) => b.className.split(/\s+/).filter(Boolean).length)).toEqual([2, 1]);
  });
});
