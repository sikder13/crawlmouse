import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect } from 'vitest';

// The login surface is the signup value-moment (§6 onboarding): no signup is required to run an audit,
// so when we DO ask, the copy must name the payoff (save + track + monitor) and reassure new users
// that the same magic link creates the account and claims their anonymous audits (anon-claim-on-signup).
// A source guard (no render) pins that copy so it can't quietly regress to a bare "enter your email".
// The copy lives in LoginForm.tsx, not page.tsx: page.tsx is a server shell that exists only to carry
// the route's metadata, which Next will not accept from a module marked 'use client'.
const src = readFileSync(resolve(__dirname, 'LoginForm.tsx'), 'utf8');

describe('login is a value-framed signup moment (U8)', () => {
  it('names the payoff for creating an account', () => {
    expect(/save every audit/i.test(src)).toBe(true);
    expect(/track your grade/i.test(src)).toBe(true);
    expect(/monitoring/i.test(src)).toBe(true);
  });

  it('communicates the no-upfront-signup anon-claim flow', () => {
    expect(/claims any audits/i.test(src)).toBe(true);
  });
});

describe('the link lifetime the form names is the one constant (note 010 b)', () => {
  it('reads AUTH_LINK_MINUTES and types no number of minutes', () => {
    expect(src).toMatch(/\{AUTH_LINK_MINUTES\}\s*minutes/);
    expect(src).not.toMatch(/\b\d+\s*minutes\b/);
  });
});

describe('the page title (Q1, pages-free-pro row 24)', () => {
  it('names the page, not the root layout’s v1 default "Grade your site’s internal linking"', async () => {
    const { metadata } = await import('./page');
    expect(metadata).toEqual({
      title: 'Sign in',
      robots: { index: false, follow: true },
      alternates: { canonical: '/login' },
    });
  });
});
