/**
 * Lane S item 7 (note 142): the check-email and expired-link states the auth design lacked, as D2's
 * small-pages file draws them (research/v2-small-pages.html, ce_verify, ce_notperson, ce_failed,
 * co_verify, co_toomany, co_notperson, co_failed). The words are production's (SEND_COPY,
 * VERIFYING_COPY); D2 boxes them: the person-check line in `.ce-msg`, a refusal in `.ce-msg.err`,
 * whose left edge is the bad colour. The page's frame stays the auth design's.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/turnstile-client', () => ({
  turnstileEnabled: () => false,
  TURNSTILE_SITE_KEY: '',
}));

import { CheckEmailScreen } from '../../components/v2/screens/check-email/CheckEmailScreen';
import door from '../../components/v2/screens/check-email/Door.module.css';
import { ContinueScreen } from '../../components/v2/screens/continue/ContinueScreen';
import { SEND_COPY } from '../../components/v2/screens/signup/send-link';
import { VERIFYING_COPY } from '../../components/v2/screens/signup/useLinkSender';
import layout from '../../components/v2/layout.module.css';
import { PREVIEWS } from '../../app/(v2-preview)/v2-preview/_preview/registry';
import { WEB_ROOT } from './_lib/tokens-css';

const dom = (markup: string) => new JSDOM(markup).window.document;
const checkEmail = (resend?: 'verifying' | 'verification' | 'failed') =>
  dom(
    renderToStaticMarkup(
      <CheckEmailScreen
        kind="signin"
        site={null}
        checksPublic={false}
        email="you@company.com"
        resend={resend}
      />,
    ),
  );
const expired = (send?: 'verifying' | 'rate_limited' | 'verification' | 'failed') =>
  dom(renderToStaticMarkup(<ContinueScreen state="expired" send={send} />));

const classes = (el: Element | null) => (el?.className ?? '').split(/\s+/).filter(Boolean);
const box = [door.msg!];
const errBox = [door.msg!, door.msgErr!];

describe('Check email: sending again (ce_*)', () => {
  it('ce_verify: the person-check line in the neutral box, and no refusal shown', () => {
    const d = checkEmail('verifying');
    const status = d.querySelector('[role="status"]')!;
    expect(status.textContent).toBe(VERIFYING_COPY);
    expect(classes(status)).toEqual(box);
    expect(classes(d.querySelector('[role="alert"]'))).toEqual([layout.srOnly]);
  });

  it.each([
    ['ce_notperson', 'verification'],
    ['ce_failed', 'failed'],
  ] as const)('%s: the refusal in the box with the bad edge', (_n, code) => {
    const d = checkEmail(code);
    const alert = d.querySelector('[role="alert"]')!;
    expect(alert.textContent).toBe(SEND_COPY[code]);
    expect(classes(alert)).toEqual(errBox);
    expect(classes(d.querySelector('[role="status"]'))).toEqual([layout.srOnly]);
  });

  it('before any resend, neither region shows a box', () => {
    const d = checkEmail();
    for (const r of d.querySelectorAll('[role="alert"], [role="status"]')) {
      expect(classes(r)).toEqual([layout.srOnly]);
    }
  });
});

describe('Link used or expired: a new link (co_*)', () => {
  it('co_verify: the person-check line in the neutral box', () => {
    const d = expired('verifying');
    const status = d.querySelector('form [role="status"]')!;
    expect(status.textContent).toBe(VERIFYING_COPY);
    expect(classes(status)).toEqual(box);
    expect(classes(d.querySelector('form [role="alert"]'))).toEqual([layout.srOnly]);
  });

  it.each([
    ['co_toomany', 'rate_limited'],
    ['co_notperson', 'verification'],
    ['co_failed', 'failed'],
  ] as const)('%s: the refusal in the box with the bad edge, named by the field', (_n, code) => {
    const d = expired(code);
    const alert = d.querySelector('form [role="alert"]')!;
    expect(alert.textContent).toBe(SEND_COPY[code]);
    expect(classes(alert)).toEqual(errBox);
    expect(d.querySelector('input[name="email"]')!.getAttribute('aria-describedby')).toBe(alert.id);
    expect(d.querySelectorAll('[data-v2-primary]').length).toBe(1);
  });
});

describe('the box, value for value with D2’s .ce-msg', () => {
  const src = readFileSync(
    join(WEB_ROOT, 'components/v2/screens/check-email/Door.module.css'),
    'utf8',
  ).replace(/\/\*[\s\S]*?\*\//g, '');
  const rule = (selector: string) =>
    [...src.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .filter((m) => (m[1] ?? '').trim() === selector)
      .map((m) => (m[2] ?? '').replace(/\s+/g, ' ').trim())
      .join(' ');

  it('.msg is .ce-msg', () => {
    expect(rule('.msg')).toBe(
      'margin: 0; padding: 10px 14px; border: 1px solid var(--v2-line); border-left: 3px solid var(--v2-fg2); border-radius: 6px; background: var(--v2-s2); font-size: 14.5px; line-height: 1.5; color: var(--v2-fg);',
    );
  });

  it('.msgErr is .ce-msg.err, after .msg so its edge wins', () => {
    expect(rule('.msgErr')).toBe('border-left-color: var(--v2-bad);');
    expect(src.indexOf('.msgErr')).toBeGreaterThan(src.indexOf('.msg {'));
  });
});

describe('the previews of these states', () => {
  const paths = PREVIEWS.map((p) => p.path);
  it.each([
    '/v2-preview/screens/check-email/person-check',
    '/v2-preview/screens/check-email/not-a-person',
    '/v2-preview/screens/check-email/send-failed',
    '/v2-preview/screens/continue/expired-person-check',
    '/v2-preview/screens/continue/expired-too-many',
    '/v2-preview/screens/continue/expired-not-a-person',
    '/v2-preview/screens/continue/expired-failed',
  ])('%s is registered', (path) => {
    expect(paths).toContain(path);
  });
});
