import { JSDOM } from 'jsdom';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ACCOUNT_VIEWERS } from '../../app/(v2-preview)/v2-preview/_preview/accounts';
import { PlanCard } from '../../components/v2/screens/settings/PlanCard';
import { fixture } from '../../lib/v2/fixtures';
import { viewAt } from '../../lib/v2/view/account';
import { accountShellView } from '../../lib/v2/view/account-shell';
import { settingsView } from '../../lib/v2/view/settings';

// Note 015: the plan and its billing are reachable from the rail, and the plan card's Cancel and
// Billing portal are buttons like the other actions, not quiet text.
const PLAN = { label: 'Plan & billing', href: '/settings/plan' };
const bad = fixture('bad-site');
const ch = fixture('challenged-site');
const KESTREL = { accountId: 'a0000000-0000-4000-8000-0000000000ca', now: ch.as_of };

describe('the rail’s Plan & billing entry', () => {
  it('follows Settings for the owner, on the account rail and the agency rail', () => {
    const own = accountShellView(viewAt(bad, ACCOUNT_VIEWERS.home()), 'Sites', {
      role: 'owner',
    }).nav;
    expect(own.slice(-2).map((n) => [n.label, n.href])).toEqual([
      ['Settings', '/settings'],
      [PLAN.label, PLAN.href],
    ]);
    const agency = accountShellView(viewAt(ch, KESTREL), 'Clients', { role: 'owner' }).nav;
    expect(agency.at(-1)).toMatchObject(PLAN);
  });

  it('is not on the rail of a role the owner-only page refuses', () => {
    for (const role of ['account_manager', 'developer'] as const) {
      const nav = accountShellView(viewAt(bad, ACCOUNT_VIEWERS.home()), 'Sites', { role }).nav;
      expect(nav.map((n) => n.label)).not.toContain(PLAN.label);
    }
  });

  it('is the current entry on the plan page, and Settings on the settings page', () => {
    const current = (rail: 'Settings' | 'Plan & billing') =>
      settingsView(bad, ACCOUNT_VIEWERS.home(), { rail })
        .shell.nav.filter((n) => n.current)
        .map((n) => n.label);
    expect(current('Plan & billing')).toEqual([PLAN.label]);
    expect(current('Settings')).toEqual(['Settings']);
  });
});

describe('the plan card’s Cancel and Billing portal', () => {
  it('are drawn as default buttons, as the card’s other actions are', () => {
    const p = settingsView(ch, KESTREL);
    const doc = new JSDOM(renderToStaticMarkup(<PlanCard plan={p.plan} columns={p.columns} />))
      .window.document;
    const buttons = [...doc.querySelectorAll('[data-v2-button]')].map((b) => [
      b.textContent,
      b.getAttribute('data-v2-button'),
    ]);
    expect(buttons).toEqual(
      expect.arrayContaining([
        ['Cancel, back to Free', 'default'],
        ['Billing portal', 'default'],
      ]),
    );
    expect(buttons.filter(([, v]) => v === 'quiet')).toEqual([]);
  });
});
