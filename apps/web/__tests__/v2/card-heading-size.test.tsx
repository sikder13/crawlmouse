/**
 * The size of a card's heading on the account screens (issue #567). Heading's `.s` and the screens'
 * own rules set it from separate stylesheets, and the order those load in changes with a page's
 * imports. So one rule has to win on specificity alone: this test takes the most specific font-size
 * rules that match each heading and fails if two of them disagree, whatever the order.
 *
 * The expected sizes are the ones in the saved screenshots (tests/visual/__snapshots__).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { proDashboardPreview } from '../../app/(v2-preview)/v2-preview/_preview/dashboard-pro';
import { proReportsPreview } from '../../app/(v2-preview)/v2-preview/_preview/reports-pro';
import { trialEndedPreview } from '../../app/(v2-preview)/v2-preview/_preview/screens';
import heading from '../../components/v2/Heading.module.css';
import account from '../../components/v2/screens/account/AccountScreen.module.css';
import competitors from '../../components/v2/screens/competitors/CompetitorsScreen.module.css';
import { ProDashboardScreen } from '../../components/v2/screens/dashboard-pro/ProDashboardScreen';
import { ReportsProScreen } from '../../components/v2/screens/reports-pro/ReportsProScreen';
import { TrialEndedScreen } from '../../components/v2/screens/trial-end/TrialEndScreen';
import trialEnd from '../../components/v2/screens/trial-end/TrialEndScreen.module.css';
import { ACCOUNT_ELEMENTS, CC27_ELEMENTS, CC31_ELEMENTS, CC31_SEAT_ELEMENTS } from './_lib/screens';

const WEB = join(__dirname, '../..');
const read = (path: string) => readFileSync(join(WEB, path), 'utf8');

const tokens = read('styles/v2/tokens.css');
const px = (value: string) => {
  const name = /^var\((--[\w-]+)\)$/.exec(value)?.[1];
  const size = name ? new RegExp(`${name}:\\s*([^;]+);`).exec(tokens)?.[1] : value;
  if (!size || !/^\d+px$/.test(size)) throw new Error(`no px size for ${value}`);
  return size;
};

interface SizeRule {
  selector: string;
  specificity: number;
  size: string;
}

/** A stylesheet's font-size rules outside @media, with its class names as the page renders them. */
function sizeRules(path: string, names: Record<string, string>): SizeRule[] {
  const css = read(path)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/@media[^{]*\{(?:[^{}]*\{[^{}]*\})*\s*\}/g, '');
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].flatMap(([, selectors, body]) => {
    const value =
      /(?:^|[;\s])font-size:\s*([^;]+);/.exec(body!)?.[1] ??
      /(?:^|[;\s])font:[^;]*?\s(\d+px)/.exec(body!)?.[1];
    if (!value || !/^(var\(|\d+px$)/.test(value)) return [];
    return selectors!.split(',').map((s) => {
      const classes = s.match(/\.[\w-]+/g)?.length ?? 0;
      const tags = s.match(/(?:^|[\s>+~])[a-z][\w-]*/g)?.length ?? 0;
      return {
        selector: s.trim().replace(/\.([\w-]+)/g, (_m, name: string) => `.${names[name]}`),
        specificity: classes * 100 + tags,
        size: value,
      };
    });
  });
}

const RULES = [
  ...sizeRules('components/v2/Heading.module.css', heading),
  ...sizeRules('components/v2/screens/account/AccountScreen.module.css', account),
  ...sizeRules('components/v2/screens/competitors/CompetitorsScreen.module.css', competitors),
  ...sizeRules('components/v2/screens/trial-end/TrialEndScreen.module.css', trialEnd),
];

/** The sizes the most specific matching rules give: one size, unless the order would decide. */
function sizesOf(el: Element): string[] {
  const matching = RULES.filter((r) => el.matches(r.selector));
  const top = Math.max(...matching.map((r) => r.specificity));
  return [...new Set(matching.filter((r) => r.specificity === top).map((r) => px(r.size)))];
}

const documentOf = (el: React.ReactElement) => new JSDOM(renderToStaticMarkup(el)).window.document;

const cardHeadings = (d: Document) => [...d.querySelectorAll(`.${account.head} h2`)];

const ALL: Record<string, () => React.ReactElement> = {
  ...ACCOUNT_ELEMENTS,
  ...CC27_ELEMENTS,
  ...CC31_SEAT_ELEMENTS,
  ...CC31_ELEMENTS,
  '/v2-preview/screens/dashboard-pro': () => (
    <ProDashboardScreen data={proDashboardPreview('change')} />
  ),
  '/v2-preview/screens/dashboard-pro/done': () => (
    <ProDashboardScreen data={proDashboardPreview('done')} />
  ),
  '/v2-preview/screens/reports-pro': () => (
    <ReportsProScreen data={proReportsPreview('made', '/v2-preview/screens/reports-pro')} />
  ),
  '/v2-preview/screens/trial-ended': () => <TrialEndedScreen data={trialEndedPreview()} />,
};

/** 18px on the dashboard, Settings and Trial ended; 15px on the other account screens. */
const LARGE = /^\/v2-preview\/screens\/(dashboard|settings|trial-ended)(\/|$)/;

const PAGES = Object.entries(ALL)
  .map(([path, build]) => ({ path, headings: cardHeadings(documentOf(build())) }))
  .filter((p) => p.headings.length > 0);

describe('a card heading keeps its size whatever order the stylesheets load in', () => {
  it.each(PAGES)('$path', ({ path, headings }) => {
    const expected = LARGE.test(path) ? '18px' : '15px';
    for (const h of headings)
      expect([h.textContent, sizesOf(h)]).toEqual([h.textContent, [expected]]);
  });

  it('reads each screen whose size the saved screenshots show', () => {
    expect(PAGES.map((p) => p.path)).toEqual(
      expect.arrayContaining(
        [
          'dashboard',
          'dashboard/day0',
          'dashboard/free-proven',
          'dashboard-pro',
          'settings',
          'settings/plan',
          'settings/delete',
          'trial-ended',
          'trial-end',
          'site',
          'site/clean',
          'site/withheld',
          'reports',
          'reports-pro',
          'seats',
          'competitors',
          'alerts',
          'agency',
          'agency/client',
          'agency/reports',
        ].map((p) => `/v2-preview/screens/${p}`),
      ),
    );
  });

  it('a named competitor’s heading is 15px', () => {
    const d = documentOf(ALL['/v2-preview/screens/competitors']!());
    const named = [...d.querySelectorAll('[data-v2-competitor] h3')];
    expect(named.length).toBeGreaterThan(0);
    for (const h of named) expect(sizesOf(h)).toEqual(['15px']);
  });
});
