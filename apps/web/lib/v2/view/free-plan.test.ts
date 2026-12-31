/**
 * What a Free account is offered where a page is Pro's (Timeline, Alerts): the same Pro action as the
 * Free dashboard, in each state of the account's trial, and to its owner alone.
 */
import { describe, expect, it } from 'vitest';
import {
  freeBackDataset,
  freeBackViewer,
  freeFirstViewer,
} from '../../../app/(v2-preview)/v2-preview/_preview/accounts';
import { fixture } from '../fixtures';
import { viewAt, type AccountView } from './account';
import { dashboardView } from './dashboard';
import { freePlanActions } from './free-plan';

const reader = (v: AccountView, role: 'owner' | 'account_manager' = 'owner') => ({
  seat: { role },
  account: { state: v.account.state, stateHistory: v.account.state_history },
});
const COMPARE = { label: 'Compare plans', href: '/pricing', primary: false };

describe('the actions of a plan card on Free', () => {
  it.each([
    ['its trial still to use', fixture('bad-site'), freeFirstViewer(), 'Start 14 days of Pro'],
    ['its trial used', freeBackDataset(), freeBackViewer(), 'Keep Pro, $19 a month'],
  ])('with %s: the dashboard’s own Pro action, then the plans', (_name, d, viewer, label) => {
    const { action } = dashboardView(d, viewer).free!.pro;
    expect(action.label).toBe(label);
    expect(freePlanActions(reader(viewAt(d, viewer)))).toEqual([
      { label: action.label, href: action.href, primary: true },
      COMPARE,
    ]);
  });

  it('for a member who is not the owner: the plans alone, as Plan & billing answers the owner only', () => {
    const v = viewAt(fixture('bad-site'), freeFirstViewer());
    expect(freePlanActions(reader(v, 'account_manager'))).toEqual([COMPARE]);
  });
});
