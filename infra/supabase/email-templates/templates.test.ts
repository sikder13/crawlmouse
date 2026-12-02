import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AUTH_LINK_MINUTES } from '../../../apps/web/lib/auth/constants';

// vitest injects __dirname in test files; this pins reads to the template dir.
const read = (f: string): string => readFileSync(join(__dirname, f), 'utf8');

const magicLink = read('magic-link.html');
const signup = read('signup.html');

// The exact verify-route contract. These strings MUST stay in lock-step with
// apps/web/app/login/verify/route.ts's verifyOtp({ token_hash, type }) allow-list
// (ALLOWED_OTP_TYPES = magiclink, signup, email). The token_hash path is the
// cross-device-robust one; the default {{ .ConfirmationURL }} PKCE link is NOT.
const MAGIC_LINK_HREF = '{{ .SiteURL }}/login/verify?token_hash={{ .TokenHash }}&type=magiclink';
const SIGNUP_QUERY = 'token_hash={{ .TokenHash }}&type=signup';
const SIGNUP_HREF = '{{ .SiteURL }}/login/verify?token_hash={{ .TokenHash }}&type=signup';

describe('magic-link.html', () => {
  it('uses the token_hash verify link with type=magiclink (cross-device-robust)', () => {
    expect(magicLink).toContain(MAGIC_LINK_HREF);
  });

  it('does NOT use the default PKCE {{ .ConfirmationURL }} link', () => {
    // The default Supabase link emits a ?code= PKCE URL and breaks cross-device sign-in.
    expect(magicLink).not.toContain('{{ .ConfirmationURL }}');
  });

  it('has no <style> block (email clients strip them; inline CSS only)', () => {
    expect(magicLink).not.toMatch(/<style[\s>]/i);
  });

  it('includes {{ .SiteURL }} and a plaintext fallback URL', () => {
    expect(magicLink).toContain('{{ .SiteURL }}');
    // The full URL appears at least twice (button href + plaintext fallback).
    const occurrences = magicLink.split(MAGIC_LINK_HREF).length - 1;
    expect(occurrences).toBeGreaterThanOrEqual(2);
  });
});

describe('signup.html', () => {
  it('uses the token_hash verify query with type=signup', () => {
    expect(signup).toContain(SIGNUP_QUERY);
  });

  it('uses the full token_hash verify link with type=signup', () => {
    expect(signup).toContain(SIGNUP_HREF);
  });

  it('does NOT use the default PKCE {{ .ConfirmationURL }} link', () => {
    expect(signup).not.toContain('{{ .ConfirmationURL }}');
  });

  it('has no <style> block (email clients strip them; inline CSS only)', () => {
    expect(signup).not.toMatch(/<style[\s>]/i);
  });

  it('includes {{ .SiteURL }} and a plaintext fallback URL', () => {
    expect(signup).toContain('{{ .SiteURL }}');
    const occurrences = signup.split(SIGNUP_HREF).length - 1;
    expect(occurrences).toBeGreaterThanOrEqual(2);
  });
});

// The sender is Supabase Auth's SMTP setting (`smtp_admin_email`), not the template's: a template that
// named magic@ or signin@ would be wrong the day the owner moves it (docs/ops/senders.md). The one
// address they name is the support inbox.
describe('the sender is not in the templates (CC-28 D10)', () => {
  it.each([
    ['magic-link.html', magicLink],
    ['signup.html', signup],
  ])('%s names no crawlmouse.com address but support@', (_name, html) => {
    const named = new Set(html.match(/[a-z0-9._+-]+@crawlmouse\.com/gi) ?? []);
    expect([...named]).toEqual(['support@crawlmouse.com']);
  });
});

// The lifetime each email states is the app's one constant (apps/web/lib/auth/constants.ts), which
// Settings, Help and the sign-in form also read. Supabase enforces the real value (`mailer_otp_exp`).
describe('the link lifetime the emails state', () => {
  for (const [name, html] of [
    ['magic-link.html', magicLink],
    ['signup.html', signup],
  ] as const) {
    it(`${name} states AUTH_LINK_MINUTES, and no other number of minutes`, () => {
      const stated = [...html.matchAll(/(\d+)\s*minutes?/gi)].map((m) => Number(m[1]));
      expect(stated.length).toBeGreaterThanOrEqual(2); // the preheader and the footer
      expect(stated.every((n) => n === AUTH_LINK_MINUTES)).toBe(true);
    });
  }
});
