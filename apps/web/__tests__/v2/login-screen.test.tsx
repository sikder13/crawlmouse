// @vitest-environment jsdom
/**
 * Log in on v2 (lane e, the design's screens "Log in" and its seven states). Each state is drawn
 * from `initial` and its copy is read from LOGIN_COPY, whose numbers come from constants; the form
 * posts the address, the browser's zone and the page asked for, and nothing the sign-up form adds.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

vi.mock('@/lib/turnstile-client', () => ({
  turnstileEnabled: () => false,
  TURNSTILE_SITE_KEY: '',
}));

import { LoginScreen } from '../../components/v2/screens/login/LoginScreen';
import { LoginForm } from '../../components/v2/screens/login/LoginForm';
import { LOGIN_COPY } from '../../components/v2/screens/login/login-copy';
import { PENDING_KEY } from '../../components/v2/screens/signup/send-link';
import { AUTH_LINK_MINUTES } from '../../lib/auth/constants';
import { TRIAL_DAYS } from '../../lib/billing/state-machine';
import { PREVIEWS } from '../../app/(v2-preview)/v2-preview/_preview/registry';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const html = (props: Partial<Parameters<typeof LoginScreen>[0]> = {}) =>
  renderToStaticMarkup(<LoginScreen doorOpen {...props} />);
const doc = (markup: string) => {
  const d = document.implementation.createHTMLDocument('');
  d.body.innerHTML = markup;
  return d.body;
};
const text = (el: Element | null) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
/**
 * What the form's regions of one role say. The form has two of each (the field's error and a refusal
 * of the send; the person check and the sent line), rendered from the start and empty until used, so
 * at most one holds text.
 */
const said = (root: Element, role: 'alert' | 'status') =>
  [...root.querySelectorAll(`form [role="${role}"]`)].map(text).filter(Boolean).join(' | ');
/** The one region of `role` in the form that holds text. */
const shown = (root: Element, role: 'alert' | 'status') =>
  [...root.querySelectorAll(`form [role="${role}"]`)].find((el) => text(el) !== '')!;
/** Whether `a` comes before `b` in the document. */
const before = (a: Element, b: Element) =>
  (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;

describe('the copy', () => {
  it('reads as the design, with the link lifetime and the trial from their constants', () => {
    expect(LOGIN_COPY.lede).toBe(
      `No password. The link works once, for ${AUTH_LINK_MINUTES} minutes, on any device: open it on your phone and this browser stays logged out.`,
    );
    expect(LOGIN_COPY.newHere.after).toBe(
      `. An address with no account gets one from this link too, with the ${TRIAL_DAYS} days of Pro.`,
    );
  });
});

describe('the empty form', () => {
  const body = doc(html());

  it('has the step, the heading and the lede', () => {
    expect(text(body.querySelector('main'))).toContain(LOGIN_COPY.kicker);
    expect(text(body.querySelector('h1'))).toBe(LOGIN_COPY.heading);
    expect(text(body.querySelector('main'))).toContain(LOGIN_COPY.lede);
  });

  it('asks for an email, as an email field, and offers one button', () => {
    const input = body.querySelector('form input[name="email"]') as HTMLInputElement;
    expect(input.type).toBe('email');
    expect(input.getAttribute('autocomplete')).toBe('email');
    expect(input.getAttribute('placeholder')).toBe('you@company.com');
    expect(input.hasAttribute('aria-invalid')).toBe(false);
    const submit = body.querySelectorAll('form button[type="submit"]');
    expect(submit).toHaveLength(1);
    expect(text(submit[0]!)).toBe(LOGIN_COPY.submit);
  });

  it('sends a new reader to /signup and a lost address to support, by mail', () => {
    const links = [...body.querySelectorAll('main a')].map((a) => [
      text(a),
      a.getAttribute('href'),
    ]);
    expect(links).toContainEqual([LOGIN_COPY.newHere.link, '/signup']);
    expect(links).toContainEqual([LOGIN_COPY.lost.link, 'mailto:support@crawlmouse.com']);
  });

  it('with the door closed, names no sign-up page and no trial (/signup is a 404 then)', () => {
    const closed = doc(html({ doorOpen: false }));
    expect(closed.querySelector('main a[href="/signup"]')).toBeNull();
    expect(text(closed.querySelector('main'))).not.toContain(`${TRIAL_DAYS} days`);
    expect(closed.querySelector('main a[href="mailto:support@crawlmouse.com"]')).not.toBeNull();
  });

  it('shows no note, no error and no status text', () => {
    expect(body.querySelector('[data-login-note]')).toBeNull();
    expect(said(body, 'alert')).toBe('');
    expect(said(body, 'status')).toBe('');
  });
});

describe('each state', () => {
  it('person check: the status says so; the button stays live, as D2’s li_verify', () => {
    const body = doc(html({ initial: 'verifying' }));
    expect(said(body, 'status')).toBe(LOGIN_COPY.verifying);
    // D2's `.hum`: above the button, under the field.
    const button = body.querySelector('button[type="submit"]') as HTMLButtonElement;
    expect(before(shown(body, 'status'), button)).toBe(true);
    expect(before(body.querySelector('input[name="email"]')!, shown(body, 'status'))).toBe(true);
    expect(button.disabled).toBe(false);
    expect(text(button)).toBe(LOGIN_COPY.submit);
  });

  it('sending: the button says Sending… and cannot be pressed again', () => {
    const body = doc(html({ initial: 'sending' }));
    const button = body.querySelector('button[type="submit"]') as HTMLButtonElement;
    expect(text(button)).toBe(LOGIN_COPY.sending);
    expect(button.disabled).toBe(true);
  });

  it('email not valid: the field is marked and described by the error', () => {
    const body = doc(html({ initial: 'invalid_email' }));
    const input = body.querySelector('input[name="email"]')!;
    const alert = shown(body, 'alert');
    expect(said(body, 'alert')).toBe(LOGIN_COPY.refused.invalid_email.join(' '));
    // D2's `.err`: under the field, inside its group, before the button.
    expect(alert.parentElement).toBe(input.closest('form > div'));
    expect(before(alert, body.querySelector('button[type="submit"]')!)).toBe(true);
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(input.getAttribute('aria-describedby')).toContain(alert.id);
    expect(text(alert)).toBe(LOGIN_COPY.refused.invalid_email.join(' '));
  });

  it('too many links: says nothing was sent; the field is not blamed', () => {
    const body = doc(html({ initial: 'rate_limited' }));
    expect(said(body, 'alert')).toBe(LOGIN_COPY.refused.rate_limited.join(' '));
    // D2's `.note.bad`: the first sentence in bold, between the field and the button.
    const note = shown(body, 'alert');
    expect(text(note.querySelector('b'))).toBe(LOGIN_COPY.refused.rate_limited[0]);
    expect(before(body.querySelector('input[name="email"]')!, note)).toBe(true);
    expect(before(note, body.querySelector('button[type="submit"]')!)).toBe(true);
    expect(body.querySelector('input[aria-invalid]')).toBeNull();
  });

  it('could not send: says nothing was sent, and the button becomes Try again', () => {
    const body = doc(html({ initial: 'failed' }));
    expect(said(body, 'alert')).toBe(LOGIN_COPY.refused.failed.join(' '));
    expect(text(body.querySelector('button[type="submit"]'))).toBe(LOGIN_COPY.retry);
  });

  it('a failed person check says so', () => {
    const body = doc(html({ initial: 'verification' }));
    expect(said(body, 'alert')).toBe(LOGIN_COPY.refused.verification.join(' '));
  });

  it('every state the design draws has its preview, and each preview is registered', () => {
    const paths = PREVIEWS.map((p) => p.path);
    for (const state of [
      '',
      '/person-check',
      '/sending',
      '/bad-email',
      '/rate-limited',
      '/failed',
      '/signed-out',
      '/next',
    ])
      expect(paths).toContain(`/v2-preview/screens/login${state}`);
  });
});

describe('the notes above the form', () => {
  it('are painted in the secondary colour, never the accent (rule 3: the button is the one orange element)', () => {
    // From the package root (vitest's cwd): under jsdom, import.meta.url is not a file URL.
    const css = readFileSync(
      join(process.cwd(), 'components/v2/screens/login/Login.module.css'),
      'utf8',
    );
    const rules = [...css.matchAll(/\.(note\w*)[^{]*\{([^}]*)\}/g)];
    expect(rules.map((r) => r[1])).toEqual(expect.arrayContaining(['note', 'noteIcon']));
    for (const [, name, body] of rules) expect(body, name).not.toContain('--v2-acc');
    expect(css).toMatch(/\.note \{[^}]*border-left: 3px solid var\(--v2-sec\)/);
  });

  it('just logged out', () => {
    const note = doc(html({ signedOut: true })).querySelector('[data-login-note]');
    expect(note?.getAttribute('role')).toBe('status');
    expect(text(note)).toBe(`${LOGIN_COPY.signedOut.title} ${LOGIN_COPY.signedOut.body}`);
  });

  it('sent here from a page that needs an account, and the page is not named', () => {
    const note = doc(html({ next: '/sites/private-site.example' })).querySelector(
      '[data-login-note]',
    );
    expect(text(note)).toBe(`${LOGIN_COPY.next.title} ${LOGIN_COPY.next.body}`);
    expect(text(note)).not.toContain('private-site');
  });

  it('a reader who just logged out is not told a page sent them', () => {
    const notes = doc(html({ signedOut: true, next: '/dashboard' })).querySelectorAll(
      '[data-login-note]',
    );
    expect(notes).toHaveLength(1);
    expect(text(notes[0]!)).toContain(LOGIN_COPY.signedOut.title);
  });
});

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

function mount(props: { doorOpen: boolean; next?: string }) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(<LoginForm {...props} />));
  (host.querySelector('input[name="email"]') as HTMLInputElement).value = ' Ann@Example.com ';
  return host;
}
async function submit(host: HTMLElement) {
  await act(async () => {
    host
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 0));
  });
}
const posted = (spy: ReturnType<typeof vi.fn>) => {
  const [url, init] = spy.mock.calls[0] as unknown as [string, RequestInit];
  return { url, body: JSON.parse(String(init.body)) as Record<string, unknown> };
};

describe('sending', () => {
  it('posts the address, the zone and the page asked for, and nothing a sign-up adds', async () => {
    const fetchSpy = vi.fn(async () => new Response('{"ok":true}'));
    vi.stubGlobal('fetch', fetchSpy);
    vi.stubGlobal('location', { ...window.location, assign: vi.fn() });
    const host = mount({ doorOpen: true, next: '/sites/a.example' });
    await submit(host);
    const { url, body } = posted(fetchSpy);
    expect(url).toBe('/api/auth/magic-link');
    expect(body.email).toBe('Ann@Example.com');
    expect(body.next).toBe('/sites/a.example');
    expect(typeof body.tz).toBe('string');
    expect(Object.keys(body).sort()).toEqual(['email', 'next', 'tz']);
  });

  it('sends no next when no page asked for one', async () => {
    const fetchSpy = vi.fn(async () => new Response('{"ok":true}'));
    vi.stubGlobal('fetch', fetchSpy);
    vi.stubGlobal('location', { ...window.location, assign: vi.fn() });
    await submit(mount({ doorOpen: true }));
    expect('next' in posted(fetchSpy).body).toBe(false);
  });

  it('door open: a sent link goes to Check your email (sign-in), with the resend kept, next included', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{"ok":true}')),
    );
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    await submit(mount({ doorOpen: true, next: '/alerts' }));
    expect(assign).toHaveBeenCalledWith('/check-email?kind=signin');
    const pending = JSON.parse(sessionStorage.getItem(PENDING_KEY) ?? 'null');
    expect(pending).toMatchObject({ email: 'Ann@Example.com', next: '/alerts' });
    expect(pending.turnstileToken).toBeUndefined();
  });

  it('door closed: /check-email is a 404, so the form says the link was sent, in place', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{"ok":true}')),
    );
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    const host = mount({ doorOpen: false });
    await submit(host);
    expect(assign).not.toHaveBeenCalled();
    expect(said(host, 'status')).toBe(LOGIN_COPY.sent);
    // With the door closed the sent line is under the button, as before.
    expect(before(host.querySelector('button[type="submit"]')!, shown(host, 'status'))).toBe(true);
  });

  it('a refusal from the route is drawn as its state', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{"code":"rate_limited"}', { status: 429 })),
    );
    const host = mount({ doorOpen: true });
    await submit(host);
    expect(said(host, 'alert')).toBe(LOGIN_COPY.refused.rate_limited.join(' '));
  });
});
