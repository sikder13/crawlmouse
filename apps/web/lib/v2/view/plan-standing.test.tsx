/**
 * A plan that will not simply go on is said on the account's first page, not on Plan & billing alone:
 * one set to end, and an agency's failed payment. The Pro dashboard says a failed payment in its own
 * headline, with the account's own plan and price.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { AccountFrame } from '../../../components/v2/screens/account/AccountFrame';
import { fixture } from '../fixtures';
import { viewAt } from './account';
import { accountShellView } from './account-shell';
import { proDashboardView } from './dashboard-pro';

const base = fixture('bad-site');
const id = base.accounts[0]!.id;
type Account = (typeof base)['accounts'][number];
const NOW = '2026-10-30T10:05:00Z';
const since = '2026-10-28T10:00:00Z';
const data = (over: Partial<Account>) => ({
  ...base,
  accounts: base.accounts.map((a) =>
    a.id === id
      ? {
          ...a,
          trial_ends_at: null,
          billing_period_months: 1 as const,
          renews_at: '2026-11-20T10:00:00Z',
          ...over,
        }
      : a,
  ),
});
const viewer = { accountId: id, now: NOW } as never;
const shell = (over: Partial<Account>, role: 'owner' | 'developer' = 'owner') =>
  accountShellView(viewAt(data(over), viewer), 'Sites', { role, firstPage: true });
const on = (state: 'pro' | 'agency') => ({ state, state_history: [{ state, since }] });

describe('the account’s first page', () => {
  it('says nothing of a plan that renews', () => {
    expect(shell(on('pro')).standing).toBeUndefined();
  });

  it.each([
    ['pro', 'Pro'],
    ['agency', 'Agency'],
  ] as const)('%s set to end: one line, with the owner’s way to keep it', (state, name) => {
    const ending = { ...on(state), renews_at: null };
    const text = `${name} is cancelled and stops when the paid period ends. The owner can keep it on Plan & billing.`;
    expect(shell(ending).standing).toMatchObject({
      text,
      link: { label: 'Keep your plan', href: '/settings/plan' },
    });
    expect(shell(ending, 'developer').standing).toEqual({ text, link: null });
    const html = renderToStaticMarkup(<AccountFrame shell={shell(ending)}>page</AccountFrame>);
    expect(html).toContain('stops when the paid period ends');
  });

  it('an agency’s failed payment, with its own price and the last grace day', () => {
    const agency = {
      state: 'past_due' as const,
      state_history: [
        { state: 'agency' as const, since: '2026-10-01T10:00:00Z' },
        { state: 'past_due' as const, since },
      ],
    };
    const text = shell({ ...agency, billing_period_months: 12 }).standing?.text;
    if (viewAt(data(agency), viewer).tier !== 'agency') throw new Error('not in its grace');
    expect(shell(agency).standing!.link!.label).toBe('Update your card');
    expect(text).toMatch(
      /^Your Agency payment of \$990.* did not go through\. Agency stays on until /,
    );
  });
});

describe('the Pro dashboard’s failed-payment headline', () => {
  it.each([
    ['pro', '$19', 'Pro stays on'],
    ['agency', '$99', 'Agency stays on'],
  ] as const)('%s: its own price and name', (plan, price, stays) => {
    const view = proDashboardView(
      data({
        state: 'past_due',
        state_history: [
          { state: plan, since: '2026-10-01T10:00:00Z' },
          { state: 'past_due', since },
        ],
      }),
      viewer,
    );
    const said = JSON.stringify(view);
    expect(said).toContain(`Your payment of ${price}`);
    expect(said).toContain(stays);
  });
});
