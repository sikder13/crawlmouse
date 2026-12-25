/**
 * The direct Pro purchase reads as a button beside the trial (#498): a 1px outline that clears 3:1
 * (WCAG 1.4.11) and a label that clears 4.5:1 in both themes, no fill of its own and no shadow, on
 * Pricing's card and feature table and on the dashboard's two cards. The trial stays the filled one.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { freeFirstViewer } from '../../app/(v2-preview)/v2-preview/_preview/accounts';
import button from '../../components/v2/Button.module.css';
import { DashboardScreen } from '../../components/v2/screens/dashboard/DashboardScreen';
import pricing from '../../components/v2/screens/pricing/Pricing.module.css';
import { PricingScreen } from '../../components/v2/screens/pricing/PricingScreen';
import { FREE_START } from '../../lib/billing/state-machine';
import { fixture } from '../../lib/v2/fixtures';
import { dashboardView } from '../../lib/v2/view/dashboard';
import { pricingView, type PricingViewer } from '../../lib/v2/view/pricing';
import { WEB_ROOT, contrast, parseTokens, tokenMap } from './_lib/tokens-css';

/** The declarations of the top-level rules whose selector list names `selector`, later ones winning. */
function declarations(sheet: string, selector: string): Record<string, string> {
  const css = readFileSync(join(WEB_ROOT, sheet), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const out: Record<string, string> = {};
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const names = m[1]!.split(',').map((s) => s.trim().replace(/\s+/g, ' '));
    if (!names.includes(selector)) continue;
    for (const d of m[2]!.split(';')) {
      const [k, ...v] = d.split(':');
      if (k && v.length) out[k.trim()] = v.join(':').trim();
    }
  }
  return out;
}

const decls = parseTokens();
const root = tokenMap(decls, 'root');
const THEMES = [
  ['light', root],
  ['dark', new Map([...root, ...tokenMap(decls, 'dark-attr')])],
] as const;

const PRICING = 'components/v2/screens/pricing/Pricing.module.css';
const BUTTON = 'components/v2/Button.module.css';

const doc = (el: React.ReactElement) => new JSDOM(renderToStaticMarkup(el)).window.document;
const controls = (d: ParentNode, label: string) =>
  [...d.querySelectorAll('a, button')].filter((e) => e.textContent === label);

describe('Pricing: Buy Pro monthly', () => {
  const FLAGS = { accountDoor: true, checksPublic: true, billing: true, agencySales: true };
  const VIEWERS: [string, PricingViewer, string][] = [
    ['signed out', { kind: 'signed_out' }, 'A'],
    [
      'trial open',
      {
        kind: 'signed_in',
        account: { id: 'acct-1', owner: true, tier: 'free', snapshot: FREE_START, customer: null },
        agency: { held: false, used: null },
      },
      'BUTTON',
    ],
  ];

  it.each(VIEWERS)(
    '%s: outlined and not filled, on the card and in the table',
    (_n, viewer, tag) => {
      const view = pricingView(viewer, 'month', new Date('2026-11-12T12:00:00Z'), FLAGS);
      const d = doc(<PricingScreen view={view} />);
      const buys = controls(d, 'Buy Pro monthly');
      expect(buys.map((b) => b.tagName)).toEqual([tag, tag]);
      for (const b of buys) {
        expect([...b.classList]).toEqual(expect.arrayContaining([pricing.btn, pricing.outlined]));
        expect(b.classList.contains(pricing.acc!)).toBe(false);
        expect(b.hasAttribute('data-v2-primary')).toBe(false);
      }
      // The outline is this control's alone, and each stands beside one filled button.
      expect(d.querySelectorAll(`.${pricing.outlined}`).length).toBe(2);
      const card = d.querySelector('[aria-labelledby="plan-pro"]')!;
      expect(card.querySelectorAll(`.${pricing.acc}`).length).toBe(1);
    },
  );

  it('is a 1px outline with no fill and no shadow', () => {
    const own = declarations(PRICING, '.m2 .btn.outlined');
    expect(own).toEqual({ border: '1px solid var(--v2-m2-ctl)' });
    const base = declarations(PRICING, '.m2 .btn');
    expect(base.background).toBe('transparent');
    expect(base.color).toBe('var(--v2-m2-fg)');
    expect(base['box-shadow']).toBeUndefined();
  });

  it.each(THEMES)('%s: the outline clears 3:1 and the label 4.5:1 on the card', (_theme, t) => {
    const v = (n: string) => t.get(`--v2-m2-${n}`)!.value;
    expect(contrast(v('ctl'), v('s1'))).toBeGreaterThanOrEqual(3);
    expect(contrast(v('fg'), v('s1'))).toBeGreaterThanOrEqual(4.5);
  });
});

describe('the dashboard: Buy Pro, $19 a month', () => {
  beforeEach(() => {
    vi.stubEnv('V2_CHECKS_PUBLIC', '1');
    vi.stubEnv('V2_BILLING', '1');
    vi.stubEnv('V2_BILLING_ONLY_USER', '');
  });
  afterEach(() => vi.unstubAllEnvs());

  // The Free body's card, and the trial card an account sees before it has a site (`free` is null).
  it.each([
    ['What Pro adds', '[data-v2-free-pro]', false],
    ['the trial card', '[data-v2-addition]', true],
  ])('%s: is the default, outlined Button', (_name, card, dayZero) => {
    const view = dashboardView(fixture('bad-site'), freeFirstViewer());
    const d = doc(<DashboardScreen data={dayZero ? { ...view, free: null } : view} />);
    const buys = controls(d, 'Buy Pro, $19 a month');
    expect(buys.length).toBe(1);
    expect(buys[0]!.closest(card) !== null).toBe(true);
    expect(buys[0]!.getAttribute('data-v2-button')).toBe('default');
    expect([...buys[0]!.classList]).toEqual([button.btn]);
  });

  it('is a 1px outline on the existing surface, with no shadow', () => {
    const base = declarations(BUTTON, '.btn');
    expect(base.border).toBe('1px solid var(--v2-ctl)');
    expect(base.background).toBe('var(--v2-s1)');
    expect(base.color).toBe('var(--v2-fg)');
    expect(base['box-shadow']).toBeUndefined();
  });

  it.each(THEMES)('%s: the outline clears 3:1 and the label 4.5:1', (_theme, t) => {
    const v = (n: string) => t.get(`--v2-${n}`)!.value;
    expect(contrast(v('ctl'), v('s1'))).toBeGreaterThanOrEqual(3);
    expect(contrast(v('fg'), v('s1'))).toBeGreaterThanOrEqual(4.5);
  });
});
