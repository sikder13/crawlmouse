/**
 * The dashboard and agency previews draw an account whose plan is paid and running: none carries the
 * line an ending plan or a failed payment puts on the first page. The records under them differ from
 * the fixture in that alone, so each view is the fixture's own less that line.
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import {
  ACCOUNT_VIEWERS,
  DATASET,
  dashboardPastDuePreview,
  dashboardPreview,
} from '../../app/(v2-preview)/v2-preview/_preview/accounts';
import {
  AGENCY_PREVIEWS,
  agencyPreview,
  type AgencyPreview,
} from '../../app/(v2-preview)/v2-preview/_preview/agency';
import { todayPastDuePreview } from '../../app/(v2-preview)/v2-preview/_preview/boards';
import { proDashboardPreview } from '../../app/(v2-preview)/v2-preview/_preview/dashboard-pro';
import { fixture } from '../../lib/v2/fixtures';
import type { SwitcherAccount } from '../../lib/v2/view/account-shell';
import { agencyHomeView } from '../../lib/v2/view/agency-matrix';
import { dashboardView } from '../../lib/v2/view/dashboard';

const without = <T extends { shell: { standing?: unknown } }>(view: T): T => {
  const shell = { ...view.shell };
  delete shell.standing;
  return { ...view, shell };
};

describe('the previews of an account’s first page', () => {
  it.each(Object.keys(ACCOUNT_VIEWERS) as (keyof typeof ACCOUNT_VIEWERS)[])(
    'dashboard, %s',
    (name) => {
      const view = dashboardPreview(name);
      expect(view.shell).not.toHaveProperty('standing');
      const raw = dashboardView(fixture(DATASET[name]), ACCOUNT_VIEWERS[name]());
      expect(view).toEqual(without(raw));
    },
  );

  it.each(Object.keys(AGENCY_PREVIEWS) as AgencyPreview[])('%s', (path) => {
    const view = agencyPreview(path);
    expect(view.shell).not.toHaveProperty('standing');
    const p: (typeof AGENCY_PREVIEWS)[AgencyPreview] & { accounts?: SwitcherAccount[] } =
      AGENCY_PREVIEWS[path];
    const raw = agencyHomeView(p.d(), p.viewer(), p.accounts ? { accounts: p.accounts } : {});
    expect(view).toEqual(without(raw));
  });
});

describe('the previews of that line', () => {
  it.each([
    ['Today', () => todayPastDuePreview().shell, 'Update your card', 'Agency payment of $99'],
    ['the dashboard', () => dashboardPastDuePreview().shell, 'Update your card', 'did not go'],
    ['Pro', () => proDashboardPreview('ending').shell, 'Keep your plan', 'stops on Sun 8 Nov.'],
  ] as const)('%s: the sentence and the owner’s link', (_, shell, label, text) => {
    const { standing } = shell();
    expect(standing!.link!.label).toBe(label);
    expect(standing!.text).toContain(text);
  });
});
