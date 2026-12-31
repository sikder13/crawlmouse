// @vitest-environment jsdom
/**
 * The account frame's primitives: AccountShell (the rail and the page), TrialCard and
 * ThemeControl, rendered and, for the theme row, pressed.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import { RouterContext } from 'next/dist/shared/lib/router-context.shared-runtime';
import type { NextRouter } from 'next/router';
import { afterEach, describe, expect, it } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { AccountShell, THEME_CHOICES, ThemeControl, TrialCard } from '../../components/v2';
import { AccountFrame } from '../../components/v2/screens/account/AccountFrame';
import { ActionControl } from '../../components/v2/screens/account/ActionControl';
import {
  BAD_ACCOUNT_ID,
  LONG_EMAIL,
  freeBackDataset,
  freeBackViewer,
  shellPreview,
} from '../../app/(v2-preview)/v2-preview/_preview/accounts';
import { AGENCY_MONTHLY } from '../../lib/billing/prices';
import { viewAt } from '../../lib/v2/view/account';
import { accountShellView } from '../../lib/v2/view/account-shell';
import { ACCOUNT_NAV, AGENCY_NAV } from '../../lib/v2/view/account-actions';
import { ACCOUNT_ELEMENTS, CC27_ELEMENTS, CC31_ELEMENTS } from './_lib/screens';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  delete document.documentElement.dataset.theme;
  window.localStorage.clear();
});

function mount(el: React.ReactElement) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(el));
  return host;
}

const MONITORING = 'Monitoring';
const NAV = [
  { label: 'Sites', href: '/dashboard', count: '5', current: true },
  { label: 'Timeline', href: '/changes', group: MONITORING, count: null, current: false },
  {
    label: 'Alerts',
    href: '/alerts',
    group: MONITORING,
    count: '1 open',
    current: false,
    urgent: true,
  },
  { label: 'Today', href: null, count: null, current: false },
  { label: 'Seats', href: '/seats', count: null, current: false },
  { label: 'Plan & billing', href: '/settings/plan', count: null, current: false },
];

const rail = (host: HTMLElement) => host.querySelector<HTMLElement>('aside[aria-label="Account"]')!;
const bar = (host: HTMLElement) => host.querySelector<HTMLElement>('[data-v2-top-bar]')!;
const menuButton = (host: HTMLElement) =>
  host.querySelector<HTMLAnchorElement>('[data-v2-menu-button]')!;

describe('AccountShell', () => {
  it('ends the rail with Log out: a POST to the logout route, after the feedback button (D-23, §2)', () => {
    const host = mount(
      <AccountShell nav={NAV}>
        <p>page</p>
      </AccountShell>,
    );
    const r = rail(host);
    const form = r.querySelector<HTMLFormElement>('form[action="/api/auth/logout"]');
    expect(form).not.toBeNull();
    expect(form!.method).toBe('post');
    const button = form!.querySelector('button')!;
    // Literal here, so a change to the shell's word fails this test. §2: "Log out", never "Sign out".
    expect([button.type, button.textContent]).toEqual(['submit', 'Log out']);
    expect(r.lastElementChild!.contains(form)).toBe(true);
    expect(host.querySelector('main form')).toBeNull();
  });

  const out = renderToStaticMarkup(
    <AccountShell nav={NAV} card={<p>card</p>} theme={<p>theme</p>} planLine="Trial · 8 days left">
      <h1>page</h1>
    </AccountShell>,
  );

  it('names the rail Account and its links Main, and marks the current page once', () => {
    expect(out).toMatch(/<aside [^>]*aria-label="Account"/);
    expect(out).toMatch(/<nav [^>]*aria-label="Main"/);
    expect(out).toMatch(
      /<a [^>]*aria-current="page"[^>]*><span>Sites<\/span><span[^>]*>5<\/span><\/a>/,
    );
    expect(out.match(/aria-current/g)).toHaveLength(1);
    expect(out).toMatch(/><span>Seats<\/span><\/a>/);
  });

  it('gathers a group’s entries under its heading, and no other entry', () => {
    const host = mount(
      <AccountShell nav={NAV}>
        <p>page</p>
      </AccountShell>,
    );
    const groups = [...rail(host).querySelectorAll('nav [role="group"]')];
    expect(groups.map((g) => g.getAttribute('aria-label'))).toEqual(['Monitoring']);
    expect(groups[0]!.querySelector('[data-v2-rail-group]')!.textContent).toBe('Monitoring');
    expect([...groups[0]!.querySelectorAll('a')].map((a) => a.textContent)).toEqual([
      'Timeline',
      'Alerts1 open',
    ]);
  });

  it('draws an entry with no page as its name and "coming", with no control', () => {
    const host = mount(
      <AccountShell nav={NAV}>
        <p>page</p>
      </AccountShell>,
    );
    const coming = [...rail(host).querySelectorAll('[data-v2-rail-coming]')];
    expect(coming.map((c) => [...c.children].map((e) => e.textContent))).toEqual([
      ['Today', 'coming'],
    ]);
    expect(coming[0]!.matches('a, button, [tabindex], [role]')).toBe(false);
    expect(coming[0]!.querySelector('a, button, [tabindex], [role]')).toBeNull();
    // Only an entry with no address carries the mark.
    expect(rail(host).querySelectorAll('[data-v2-coming]')).toHaveLength(1);
  });

  it('draws Plan & billing in the foot over its plan line, not among the rail links', () => {
    const host = mount(
      <AccountShell nav={NAV} planLine="Trial · 8 days left">
        <p>page</p>
      </AccountShell>,
    );
    const nav = rail(host).querySelector('nav')!;
    expect([...nav.querySelectorAll('a')].map((a) => a.textContent)).toEqual([
      'Sites5',
      'Timeline',
      'Alerts1 open',
      'Seats',
    ]);
    const foot = rail(host).querySelector('[data-v2-rail-foot]')!;
    const plan = foot.querySelector<HTMLAnchorElement>('a[href="/settings/plan"]')!;
    expect([...plan.children].map((c) => c.textContent)).toEqual([
      'Plan & billing',
      'Trial · 8 days left',
    ]);
  });

  it('scrolls the entries alone: the plan card stands between them and the foot, outside the scroll', () => {
    const host = mount(
      <AccountShell nav={NAV} card={<p>card</p>}>
        <p>page</p>
      </AccountShell>,
    );
    const scroll = rail(host).querySelector('[data-v2-rail-scroll]')!;
    const card = rail(host).querySelector('[data-v2-rail-card]')!;
    expect([...scroll.children].map((c) => c.tagName)).toEqual(['NAV']);
    expect(card.textContent).toBe('card');
    expect(card.previousElementSibling).toBe(scroll);
    expect(card.nextElementSibling).toBe(rail(host).querySelector('[data-v2-rail-foot]'));
  });

  it('puts the page in the one <main>, after a top bar, with no site footer', () => {
    expect(out.match(/<main/g)).toHaveLength(1);
    expect(out).toMatch(/<main[^>]*id="account-main"[^>]*><h1>page<\/h1><\/main>/);
    expect(out).not.toContain('<footer');
    const barAt = out.indexOf('data-v2-top-bar');
    expect(barAt).toBeGreaterThan(0);
    expect(barAt).toBeLessThan(out.indexOf('<main'));
  });

  it('keeps everything before <main> in a landmark: the skip link, then the rail, then the bar', () => {
    const before = out.slice(0, out.indexOf('<main'));
    expect(before).toMatch(/^<div[^>]*><a href="#account-main"[^>]*>Skip to the page<\/a><aside /);
    expect(before).toMatch(/<\/aside><div[^>]*><header [^>]*data-v2-top-bar=""/);
    expect(before.endsWith('</header>')).toBe(true);
    expect(out.match(/<header/g)).toHaveLength(1);
  });

  it('names one logo link, to the dashboard: the bar’s phone logo is drawn, but not a second link to focus or announce', () => {
    const homes = [...out.matchAll(/<a [^>]*aria-label="Crawlmouse dashboard"[^>]*>/g)].map(
      (m) => m[0],
    );
    expect(homes).toHaveLength(2);
    for (const h of homes) expect(h).toContain('href="/dashboard"');
    expect(out).not.toContain('aria-label="Crawlmouse home"');
    const inBar = out.slice(out.indexOf('data-v2-top-bar'));
    const barHome = homes.find((h) => inBar.includes(h))!;
    expect(barHome).toContain('aria-hidden="true"');
    expect(barHome).toContain('tabindex="-1"');
    const railHome = homes.find((h) => h !== barHome)!;
    expect(railHome).not.toContain('aria-hidden');
  });

  it('titles the top bar with the current rail item, or the page’s own title, and holds its actions', () => {
    let host = mount(
      <AccountShell nav={NAV}>
        <p>page</p>
      </AccountShell>,
    );
    expect(bar(host).querySelector('[data-v2-page-title]')!.textContent).toBe('Sites');
    act(() => root!.unmount());
    root = null;
    host = mount(
      <AccountShell nav={NAV} title="example-outfitter.com" actions={<a href="/x">Add a site</a>}>
        <p>page</p>
      </AccountShell>,
    );
    expect(bar(host).querySelector('[data-v2-page-title]')!.textContent).toBe(
      'example-outfitter.com',
    );
    expect(bar(host).querySelector('[data-v2-bar-actions] a')!.textContent).toBe('Add a site');
  });

  it('draws no theme control in the top bar (owner ruling: Settings and Home’s footer only)', () => {
    const host = mount(
      <AccountShell nav={NAV} theme={<div role="group" aria-label="Theme" />}>
        <p>page</p>
      </AccountShell>,
    );
    expect(bar(host).querySelector('[role="group"], [aria-pressed]')).toBeNull();
  });

  it('opens the rail from the menu button: a link to the rail without script, a toggle with it', () => {
    const host = mount(
      <AccountShell nav={NAV}>
        <p>page</p>
      </AccountShell>,
    );
    const b = menuButton(host);
    const r = rail(host);
    // Without script the link's #fragment targets the rail, and CSS shows it on a phone.
    expect(b.getAttribute('href')).toBe(`#${r.id}`);
    expect(b.textContent).toBe('');
    expect(b.getAttribute('aria-label')).toBe('Open the menu');
    expect(b.getAttribute('aria-controls')).toBe(r.id);
    expect(b.getAttribute('aria-expanded')).toBe('false');

    const click = new MouseEvent('click', { bubbles: true, cancelable: true });
    act(() => {
      b.dispatchEvent(click);
    });
    expect(click.defaultPrevented).toBe(true);
    expect(b.getAttribute('aria-expanded')).toBe('true');
    expect(b.getAttribute('aria-label')).toBe('Close the menu');
    expect(host.querySelector('[data-v2-account-shell]')!.getAttribute('data-menu')).toBe('open');
    // Opening moves focus to the page the reader is on.
    expect(document.activeElement).toBe(r.querySelector('a[aria-current]'));

    act(() => {
      document.activeElement!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      );
    });
    expect(b.getAttribute('aria-expanded')).toBe('false');
    expect(host.querySelector('[data-v2-account-shell]')!.getAttribute('data-menu')).toBeNull();
    expect(document.activeElement).toBe(b);
  });

  describe('its links change page without a full document reload (issue #567)', () => {
    /** The shell under a router that records where it is sent, and what a click on `link` did. */
    const mountRouted = (el: React.ReactElement) => {
      const pushed: string[] = [];
      const router = {
        push: async (href: string) => void pushed.push(href),
        prefetch: async () => undefined,
      } as unknown as NextRouter;
      const host = mount(<RouterContext.Provider value={router}>{el}</RouterContext.Provider>);
      const click = (link: HTMLAnchorElement) => {
        const e = new MouseEvent('click', { bubbles: true, cancelable: true });
        act(() => void link.dispatchEvent(e));
        // A click the browser is left to follow is a document load.
        return { handled: e.defaultPrevented, to: pushed.at(-1) };
      };
      return { host, click };
    };

    it('every link of the rail, Plan & billing and the logo among them', () => {
      const { host, click } = mountRouted(
        <AccountShell nav={NAV}>
          <p>page</p>
        </AccountShell>,
      );
      const links = [...rail(host).querySelectorAll('a')];
      expect(links.map((a) => a.getAttribute('href'))).toEqual([
        '/dashboard',
        ...NAV.flatMap((n) => n.href ?? []),
      ]);
      for (const link of links)
        expect(click(link), link.textContent!).toEqual({
          handled: true,
          to: link.getAttribute('href'),
        });
    });

    it('the Billing link of the rail’s card', () => {
      const { host, click } = mountRouted(
        <AccountFrame shell={shellPreview('day0')}>page</AccountFrame>,
      );
      const billing = [...rail(host).querySelectorAll('a')].find(
        (a) => a.textContent === 'Billing',
      )!;
      expect(click(billing)).toEqual({ handled: true, to: '/settings/plan' });
    });

    it('closes the phone menu, which no reload does any more', () => {
      const { host, click } = mountRouted(
        <AccountShell nav={NAV}>
          <p>page</p>
        </AccountShell>,
      );
      const b = menuButton(host);
      act(() => b.click());
      expect(b.getAttribute('aria-expanded')).toBe('true');
      click(rail(host).querySelector<HTMLAnchorElement>('a[aria-current]')!);
      expect(b.getAttribute('aria-expanded')).toBe('false');
    });
  });

  it('closes the open menu from the button too, focus staying on it', () => {
    const host = mount(
      <AccountShell nav={NAV}>
        <p>page</p>
      </AccountShell>,
    );
    const b = menuButton(host);
    act(() => b.click());
    act(() => b.click());
    expect(b.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(b);
  });
});

describe('TrialCard', () => {
  it('shows when the trial ends, what is left and what it leaves, and is not a landmark', () => {
    const out = renderToStaticMarkup(
      <TrialCard title="Pro, trial · ends Sat 7 Nov" left="8 days left" note="Then Free.">
        <button type="button">Keep</button>
      </TrialCard>,
    );
    expect(out).not.toMatch(/<section|aria-label/);
    expect(out).toContain('>Pro, trial · ends Sat 7 Nov<');
    expect(out).toContain('8 days left');
    expect(out).toContain('Then Free.');
    expect(out).toContain('<button type="button">Keep</button>');
  });
});

describe('ThemeControl', () => {
  it('offers System, Light and Dark, with the saved one pressed', () => {
    for (const initial of THEME_CHOICES) {
      const out = renderToStaticMarkup(<ThemeControl initial={initial} action="/api/me" />);
      const pressed = [...out.matchAll(/aria-pressed="true"[^>]*>(\w+)</g)].map((m) => m[1]);
      expect(pressed).toEqual([{ system: 'System', light: 'Light', dark: 'Dark' }[initial]]);
      expect(out.match(/<button/g)).toHaveLength(3);
      expect(out).toMatch(/role="group" aria-labelledby="[^"]+"/);
    }
  });

  it('applies a choice to the page at once, and System hands it back to the device', () => {
    const host = mount(<ThemeControl initial="system" action="/api/me" />);
    const button = (label: string) =>
      [...host.querySelectorAll('button')].find((b) => b.textContent === label)!;
    act(() => button('Dark').click());
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(button('Dark').getAttribute('aria-pressed')).toBe('true');
    expect(window.localStorage.getItem('crawlmouse-theme')).toBe('dark');
    act(() => button('System').click());
    expect(document.documentElement.dataset.theme).toBeUndefined();
  });

  it('posts PATCH to the route it is given, and stops the submit in a preview', () => {
    const host = mount(<ThemeControl initial="light" action="/api/me" />);
    const form = host.querySelector('form')!;
    expect(form.getAttribute('method')).toBe('post');
    expect(form.getAttribute('action')).toBe('/api/me');
    expect(form.querySelector<HTMLInputElement>('input[name="_method"]')!.value).toBe('PATCH');
    const submit = new Event('submit', { bubbles: true, cancelable: true });
    act(() => {
      form.dispatchEvent(submit);
    });
    expect(submit.defaultPrevented).toBe(true);
  });

  it('wears the seat’s saved theme when this browser kept none, as its pressed button says', () => {
    const host = mount(<ThemeControl initial="dark" action="/api/me" />);
    expect(host.querySelector('button[aria-pressed="true"]')!.textContent).toBe('Dark');
    expect(document.documentElement.dataset.theme).toBe('dark');
  });

  it('starts from the choice this browser kept', () => {
    window.localStorage.setItem('crawlmouse-theme', 'light');
    const host = mount(<ThemeControl initial="dark" action="/api/me" />);
    const pressed = host.querySelector('button[aria-pressed="true"]')!;
    expect(pressed.textContent).toBe('Light');
    expect(document.documentElement.dataset.theme).toBe('light');
  });
});

describe('ActionControl', () => {
  const action = {
    label: 'Copy fix',
    route: '/api/fixes/[id]/packet',
    href: '/api/fixes/f/packet',
    method: 'get' as const,
    fields: {},
    primary: false,
    context: null,
  };

  it('scrolls itself into view on keyboard focus, and not when a pointer focuses it', () => {
    const host = mount(<ActionControl action={action} />);
    const link = host.querySelector('a')!;
    const scrolled: string[] = [];
    link.scrollIntoView = () => void scrolled.push('scrolled');
    const keyboard = (yes: boolean) =>
      (link.matches = (q: string) => (q === ':focus-visible' ? yes : false));
    keyboard(false);
    act(() => link.focus());
    act(() => link.blur());
    expect(scrolled).toEqual([]);
    keyboard(true);
    act(() => link.focus());
    expect(scrolled).toEqual(['scrolled']);
  });
});

describe('AccountFrame', () => {
  it('renders the trial card’s keep action as a stopped POST to checkout', () => {
    const host = mount(<AccountFrame shell={shellPreview('home')}>page</AccountFrame>);
    const form = [...host.querySelectorAll('form')].find(
      (f) => f.getAttribute('action') === '/api/billing/checkout',
    )!;
    expect(form.textContent).toBe('Keep Pro, $19 a month');
    expect(form.querySelector<HTMLInputElement>('input[name="plan"]')!.value).toBe('pro');
    const submit = new Event('submit', { bubbles: true, cancelable: true });
    act(() => {
      form.dispatchEvent(submit);
    });
    expect(submit.defaultPrevented).toBe(true);
  });

  it('links billing on the first run, and has no orange element (the rail is not the action)', () => {
    const out = renderToStaticMarkup(
      <AccountFrame shell={shellPreview('day0')}>page</AccountFrame>,
    );
    expect(out).toMatch(/<a href="\/settings\/plan">Billing<\/a>/);
    expect(out).not.toContain('data-v2-primary');
  });

  it('writes the trial’s days left under Plan & billing in the foot', () => {
    const shell = shellPreview('home');
    expect(shell.trial).not.toBeNull();
    const host = mount(<AccountFrame shell={shell}>page</AccountFrame>);
    const plan = host.querySelector('[data-v2-rail-foot] a[href="/settings/plan"]')!;
    expect(plan.lastElementChild!.textContent).toBe(`Trial · ${shell.trial!.left}`);
  });

  it('writes no plan and price under Plan & billing on Agency: the card over the foot has them', () => {
    const host = mount(CC31_ELEMENTS['/v2-preview/screens/agency']!());
    const card = host.querySelector('[data-v2-rail-card]')!;
    expect(card.textContent).toContain(`Agency · $${AGENCY_MONTHLY} a month`);
    const foot = host.querySelector('[data-v2-rail-foot]')!;
    expect(foot.querySelector('a[href="/settings/plan"]')!.textContent).toBe('Plan & billing');
    expect(foot.textContent).not.toContain('$');
  });
});

describe('the rail’s entries (the Menu board, issue #642)', () => {
  /** Each entry's heading, name and address, as the board lists them. */
  const listed = (nav: typeof ACCOUNT_NAV | typeof AGENCY_NAV) =>
    nav.map((l) => [('group' in l && l.group) || null, l.label, l.href]);

  it('are the board’s for Free and Pro, in its order, with Plan & billing last (drawn in the foot)', () => {
    expect(listed(ACCOUNT_NAV)).toEqual([
      [null, 'Sites', '/dashboard'],
      ['Monitoring', 'Changes', '/changes'],
      ['Monitoring', 'Alerts', '/alerts'],
      [null, 'Competitors', '/competitors'],
      [null, 'Reports', '/reports'],
      [null, 'Integrations', '/settings/integrations'],
      [null, 'Seats', '/seats'],
      [null, 'Settings', '/settings'],
      [null, 'Plan & billing', '/settings/plan'],
    ]);
  });

  it('are the board’s for Agency, in its order', () => {
    expect(listed(AGENCY_NAV)).toEqual([
      [null, 'Clients', '/agency'],
      ['Monitoring', 'Today', null],
      ['Monitoring', 'Changes', '/changes'],
      ['Monitoring', 'Alerts', '/alerts'],
      [null, 'Reports', '/reports'],
      [null, 'Integrations', '/settings/integrations'],
      [null, 'Seats', '/seats'],
      [null, 'Settings', '/settings'],
      [null, 'Plan & billing', '/settings/plan'],
    ]);
  });

  it('never send to a developer from the menu, and hold no watched pages', () => {
    for (const { label } of [...ACCOUNT_NAV, ...AGENCY_NAV]) {
      expect(label).not.toMatch(/developer|watched pages/i);
    }
  });
});

describe('every account preview names its page in the top bar', () => {
  const elements = { ...ACCOUNT_ELEMENTS, ...CC27_ELEMENTS, ...CC31_ELEMENTS };
  const titled = Object.entries(elements)
    .map(([path, el]) => [path, renderToStaticMarkup(el())] as const)
    .filter(([, html]) => html.includes('data-v2-page-title'));
  it('renders the shell on the account previews', () => {
    expect(titled.length).toBeGreaterThan(30);
  });
  it.each(titled.map(([p]) => p))('%s', (path) => {
    const html = titled.find(([p]) => p === path)![1];
    const title = /data-v2-page-title="">([^<]*)</.exec(html)?.[1] ?? '';
    expect(title.trim()).not.toBe('');
  });
  it('keeps the whole title in its text and its title attribute, for a phone’s cut (issue #807)', () => {
    const html = elements['/v2-preview/screens/site']!();
    const doc = new JSDOM(renderToStaticMarkup(html)).window.document;
    const title = doc.querySelector('[data-v2-page-title]')!;
    expect(title.textContent).toBe('example-outfitter.com');
    expect(title.getAttribute('title')).toBe('example-outfitter.com');
  });
  it('titles the agency gate and switch pages by the page the reader came to', () => {
    const titleOf = (path: string) =>
      /data-v2-page-title="">([^<]*)</.exec(renderToStaticMarkup(elements[path]!()))?.[1];
    expect(titleOf('/v2-preview/screens/agency/gate')).toBe('Clients');
    expect(titleOf('/v2-preview/screens/agency/open')).toBe('Clients');
    expect(titleOf('/v2-preview/screens/agency/reports/gate')).toBe('Reports');
  });
});

describe('the rail for a one-account seat, and its foot (v2-alerts.html, Q1 078)', () => {
  const home = () => shellPreview('home');

  it('names the account under the logo with its plan and sites, from the account', () => {
    expect(home().switcher).toBeNull();
    // bad-site's account has no name: the block names its first site; the address is at the foot.
    expect(home().me.account).toBe('example-outfitter.com');
    expect(home().me.email).toBe('you@company.com');
    expect(home().me.line).toMatch(/^Pro trial · \d+ of \d+ sites$/);
  });

  it('draws that block where no switcher is drawn, and the switcher in its place where one is', () => {
    const html = renderToStaticMarkup(
      <AccountFrame shell={home()}>
        <p>page</p>
      </AccountFrame>,
    );
    const doc = new JSDOM(html).window.document;
    const block = doc.querySelector('[data-v2-account-block]')!;
    expect(block.textContent).toBe(`${home().me.account}${home().me.line}`);
    expect(block.closest('aside')).not.toBeNull();
  });

  it('closes the foot with the reader’s email and a Log out beside it', () => {
    const html = renderToStaticMarkup(
      <AccountFrame shell={home()}>
        <p>page</p>
      </AccountFrame>,
    );
    const doc = new JSDOM(html).window.document;
    const me = doc.querySelector('[data-v2-rail-me]')!;
    expect(me.querySelector('[data-v2-rail-email]')!.textContent).toBe(home().me.email);
    expect(me.querySelector('button[type="submit"]')!.textContent).toBe('Log out');
    expect(doc.querySelector('[data-v2-rail-foot]')!.lastElementChild).toBe(me);
  });

  it('keeps a long email whole in the element’s text and title (issue #764)', () => {
    const host = mount(
      <AccountShell nav={NAV} email={LONG_EMAIL}>
        <p>page</p>
      </AccountShell>,
    );
    const email = host.querySelector('[data-v2-rail-email]')!;
    expect(email.textContent).toBe(LONG_EMAIL);
    expect(email.getAttribute('title')).toBe(LONG_EMAIL);
    // Its text is what a screen reader reads: nothing hides or renames it.
    expect(email.closest('[aria-hidden]')).toBeNull();
    expect(email.hasAttribute('aria-label')).toBe(false);
  });

  it('draws the email on one line, cut with an ellipsis, in a flex item that may shrink', () => {
    const css = readFileSync(
      join(__dirname, '..', '..', 'components', 'v2', 'AccountShell.module.css'),
      'utf8',
    );
    const rule = /^\.email\s*\{([^}]*)\}/m.exec(css)![1]!;
    for (const declaration of [
      'min-width: 0;',
      'overflow: hidden;',
      'text-overflow: ellipsis;',
      'white-space: nowrap;',
    ])
      expect(rule).toContain(declaration);
    expect(rule).not.toContain('overflow-wrap');
  });
});

describe('the rail’s plan line and Pro tags (v2-dashboard-pro.html and -free.html, S1 079)', () => {
  it('reads the plan under Plan & billing: the trial’s days on a trial', () => {
    expect(shellPreview('home').planLine).toMatch(/^Trial · /);
  });

  it('reads "Free" on Free, and nothing on paid Pro, whatever the billing period', () => {
    const free = accountShellView(viewAt(freeBackDataset(), freeBackViewer()), 'Sites', {
      role: 'owner',
    });
    expect(free.planLine).toBe('Free');
    const paid = (months: 1 | 12) => {
      const d = freeBackDataset();
      d.accounts = d.accounts.map((a) =>
        a.id === BAD_ACCOUNT_ID
          ? {
              ...a,
              state: 'pro' as const,
              state_history: [
                ...a.state_history,
                { state: 'pro' as const, since: a.trial_ends_at! },
              ],
              billing_period_months: months,
            }
          : a,
      );
      return accountShellView(viewAt(d, freeBackViewer()), 'Sites', { role: 'owner' }).planLine;
    };
    expect(paid(1)).toBeNull();
    expect(paid(12)).toBeNull();
  });

  it('tags Reports and Competitors "Pro" on Free only, draws the tags, and marks neither coming', () => {
    expect(shellPreview('home').nav.some((n) => n.tag)).toBe(false);
    const shell = accountShellView(viewAt(freeBackDataset(), freeBackViewer()), 'Sites', {
      role: 'owner',
    });
    expect(shell.nav.filter((n) => n.tag).map((n) => [n.label, n.tag])).toEqual([
      ['Competitors', 'Pro'],
      ['Reports', 'Pro'],
    ]);
    const doc = new JSDOM(
      renderToStaticMarkup(
        <AccountFrame shell={shell}>
          <p>page</p>
        </AccountFrame>,
      ),
    ).window.document;
    const tags = [...doc.querySelectorAll('aside nav [data-v2-rail-tag]')];
    expect(tags.map((t) => t.closest('a')!.textContent)).toEqual(['CompetitorsPro', 'ReportsPro']);
    expect(doc.querySelector('[data-v2-rail-coming]')).toBeNull();
  });

  it('passes a page’s top-bar actions through the frame', () => {
    const html = renderToStaticMarkup(
      <AccountFrame shell={shellPreview('home')} actions={<a href="#add-site">Add a site</a>}>
        <p>page</p>
      </AccountFrame>,
    );
    const doc = new JSDOM(html).window.document;
    expect(doc.querySelector('[data-v2-bar-actions] a')!.getAttribute('href')).toBe('#add-site');
  });
});
