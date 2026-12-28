/**
 * Issue #619: Settings › Plan for a paying Pro and a paying Agency account, before and after
 * Cancel's first click. Each preview's page is rendered as the visual harness opens it. The dates
 * are worked out by hand from the stand-in accounts' `renews_at`: 2026-11-25 is a Wednesday and
 * 2026-11-20 a Friday, both at 15:00Z, 10:00 in Indianapolis.
 */
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { PREVIEWS } from '../../app/(v2-preview)/v2-preview/_preview/registry';
import {
  PAID_PLAN_PREVIEWS,
  type PaidPlanPreview,
} from '../../app/(v2-preview)/v2-preview/_preview/screens';

vi.mock('server-only', () => ({}));

const PATH = '/v2-preview/screens/settings/plan';
const CASES: {
  path: PaidPlanPreview;
  plan: 'Pro' | 'Agency';
  ends: string;
  confirm: boolean;
  page: () => Promise<{ default: () => ReactElement }>;
}[] = [
  {
    path: `${PATH}/pro`,
    plan: 'Pro',
    ends: 'Wed 25 Nov',
    confirm: false,
    page: () => import('../../app/(v2-preview)/v2-preview/screens/settings/plan/pro/page'),
  },
  {
    path: `${PATH}/pro-confirm`,
    plan: 'Pro',
    ends: 'Wed 25 Nov',
    confirm: true,
    page: () => import('../../app/(v2-preview)/v2-preview/screens/settings/plan/pro-confirm/page'),
  },
  {
    path: `${PATH}/agency`,
    plan: 'Agency',
    ends: 'Fri 20 Nov',
    confirm: false,
    page: () => import('../../app/(v2-preview)/v2-preview/screens/settings/plan/agency/page'),
  },
  {
    path: `${PATH}/agency-confirm`,
    plan: 'Agency',
    ends: 'Fri 20 Nov',
    confirm: true,
    page: () =>
      import('../../app/(v2-preview)/v2-preview/screens/settings/plan/agency-confirm/page'),
  },
];

describe('the paid plan previews (issue #619)', () => {
  it('are the four this file reads, each registered once with no orange element', () => {
    expect(Object.keys(PAID_PLAN_PREVIEWS).sort()).toEqual(CASES.map((c) => c.path).sort());
    for (const { path } of CASES)
      expect(PREVIEWS.filter((p) => p.path === path)).toMatchObject([
        { kind: 'screen', orange: 0 },
      ]);
  });

  describe.each(CASES)('$path', ({ path, plan, ends, confirm, page }) => {
    const view = PAID_PLAN_PREVIEWS[path]();

    it('is the plan, active and paid, on the Plan & billing rail entry', () => {
      expect(view.plan.name).toBe(plan);
      // A trial has days left, and a trial, Free, past due and an ending plan each have a note.
      expect(view.plan.left).toBeNull();
      expect(view.plan.note).toBeNull();
      expect(view.shell.nav.filter((n) => n.current).map((n) => n.label)).toEqual([
        'Plan & billing',
      ]);
    });

    it('follows the reader’s system theme, so its light and dark pictures differ', () => {
      expect(view.shell.theme).toBe('system');
    });

    it(
      confirm
        ? 'has the confirm step in place of the Cancel row’s button'
        : 'has the button on the Cancel row, and no confirm step',
      () => {
        const row = view.plan.terms[0]!;
        expect(row.label).toBe('Cancel');
        expect(row.text).toMatch(/^Two clicks, effective at the end of the paid month\./);
        if (!confirm) {
          expect(row.action).toMatchObject({
            label: 'Cancel, back to Free',
            href: '/api/billing/cancel',
            method: 'post',
          });
          expect(view.plan.confirm).toBeNull();
          return;
        }
        // The view gives the first click's place to the second: one cancel form at a time.
        expect(row.action).toBeNull();
        expect(view.plan.confirm).toMatchObject({
          text: `${plan} runs until ${ends}, then the account is on Free and nothing more is charged.`,
          action: { label: `Yes, cancel ${plan}`, href: '/api/billing/cancel' },
        });
      },
    );

    it('its page draws that button and not the other', async () => {
      const { default: Page } = await page();
      const html = renderToStaticMarkup(Page());
      expect(html.includes(`>Yes, cancel ${plan}<`)).toBe(confirm);
      expect(html.includes('>Cancel, back to Free<')).toBe(!confirm);
    });
  });
});
