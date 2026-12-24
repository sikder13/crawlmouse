/**
 * Settings against Final-Settings: the visible text outside the rail equals the locked HTML with the
 * registered changes applied (lib/v2/copy/settings.ts) and nothing else; one orange element, Save;
 * every form posts to a known route and is stopped; the email field is filled from the account.
 */
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { AccountFrame } from '../../components/v2/screens/account/AccountFrame';
import { PlanScreen } from '../../components/v2/screens/settings/PlanScreen';
import { SettingsScreen } from '../../components/v2/screens/settings/SettingsScreen';
import { settingsPreview } from '../../app/(v2-preview)/v2-preview/_preview/screens';
import { ACCOUNT_ACTIONS } from '../../lib/v2/view/account-actions';
import { CC27B_ROUTES, settingsView } from '../../lib/v2/view/settings';
import { fixture } from '../../lib/v2/fixtures';
import { ACCOUNT_VIEWERS } from '../../app/(v2-preview)/v2-preview/_preview/accounts';
import { expected, firstDifference, locked, renderedText, withoutShell } from './_lib/lock';

const render = (name: 'home' | 'clean') =>
  renderToStaticMarkup(<SettingsScreen data={settingsPreview(name)} />);
const primaries = (html: string) => html.match(/data-v2-primary=""/g) ?? [];
const main = (html: string) => html.slice(html.indexOf('<main'));
const ROUTES = [...Object.values(ACCOUNT_ACTIONS), ...Object.values(CC27B_ROUTES)].map(
  (a) => new RegExp(`^${a.route.replace(/\[\w+\]/g, '[^/]+')}$`),
);

describe('Settings against Final-Settings', () => {
  const html = render('home');

  it('reads as the locked HTML outside the rail, with each registered change and nothing else', () => {
    expect(
      firstDifference(
        expected(withoutShell(locked('Final-Settings.dc.html')).rest, 'settings'),
        renderedText(withoutShell(html).rest),
      ),
    ).toBeNull();
  });

  it('marks Settings in the rail and has one orange element: Save', () => {
    expect(html).toMatch(/aria-current="page"[^>]*><span>Settings</);
    expect(primaries(html)).toHaveLength(1);
    expect(html).toMatch(/data-v2-primary=""[^>]*>Save</);
  });

  it('posts every form on the page to a route ACCOUNT_ACTIONS or CC27B_ROUTES names, never with a GET', () => {
    const forms = [...main(html).matchAll(/<form [^>]*>/g)].map(([tag]) => [
      tag.match(/ method="([^"]+)"/)?.[1],
      tag.match(/ action="([^"]+)"/)?.[1],
    ]);
    // The account form, two email switches and Keep; Delete is a link to its confirmation step.
    expect(forms).toHaveLength(4);
    for (const [method, action] of forms) {
      expect(method).toBe('post');
      expect(
        ROUTES.some((r) => r.test(action!)),
        action,
      ).toBe(true);
    }
  });

  it('fills the address field from the account and ties each hint to its field', () => {
    const input = html.match(/<input [^>]*id="account-email"[^>]*>/)![0];
    expect(input).toContain('name="newEmail"');
    expect(input).toContain('value="you@company.com"');
    expect(input).toContain('aria-describedby="account-email-hint"');
    expect(html).toContain('id="account-email-hint"');
  });
});

describe('Settings shows one plan card (#527)', () => {
  // The page's card and the rail's (TrialCard, which draws the trial and the Agency plan).
  const cards = (html: string) => ({
    page: html.match(/data-v2-plan-card=""/g)?.length ?? 0,
    rail: html.match(/data-v2-trial-card=""/g)?.length ?? 0,
  });
  const VIEWS = {
    'Pro trial': () => settingsPreview('home'),
    Free: () => settingsPreview('clean'),
    Agency: () => settingsView(fixture('challenged-site'), ACCOUNT_VIEWERS.withheld()),
  };

  it.each(Object.entries(VIEWS))('%s: the page’s card and none in the rail', (_, view) => {
    const data = view();
    expect(cards(renderToStaticMarkup(<SettingsScreen data={data} />))).toEqual({
      page: 1,
      rail: 0,
    });
    expect(cards(renderToStaticMarkup(<PlanScreen data={data} />))).toEqual({ page: 1, rail: 0 });
  });

  it('the rail draws its card on a page without one, so the count above can fail', () => {
    for (const name of ['Pro trial', 'Agency'] as const) {
      const html = renderToStaticMarkup(
        <AccountFrame shell={VIEWS[name]().shell}>page</AccountFrame>,
      );
      expect(cards(html), name).toEqual({ page: 0, rail: 1 });
    }
  });
});

describe('Settings, free', () => {
  it('has one orange element and no trial reminder date', () => {
    const html = render('clean');
    expect(primaries(html)).toHaveLength(1);
    expect(html).toContain('only during a trial');
  });
});
