import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { domainToASCII } from 'node:url';
import { checkHost } from './hostname';

describe('checking the address typed on Home', () => {
  it('accepts a domain, with or without scheme, path, port, query or a trailing dot', () => {
    for (const input of [
      'example.com',
      ' Example.COM ',
      'https://example.com',
      'http://www.example.com/path?q=1#x',
      'example.com:8443/a',
      'example.com.',
      'shop.example.co.uk',
    ]) {
      const r = checkHost(input);
      expect(r.ok, input).toBe(true);
    }
    expect(checkHost('HTTPS://Shop.Example.com/x')).toEqual({ ok: true, host: 'shop.example.com' });
  });

  it('turns an internationalised domain into the name a crawler requests', () => {
    expect(checkHost('bücher.example')).toEqual({ ok: true, host: 'xn--bcher-kva.example' });
  });

  it('asks for an address when nothing was typed', () => {
    expect(checkHost('   ')).toMatchObject({ ok: false, reason: 'empty' });
  });

  it('refuses an IP address, localhost, a single name and another scheme, each with its own reason', () => {
    expect(checkHost('192.168.0.1')).toMatchObject({ ok: false, reason: 'ip' });
    expect(checkHost('http://[::1]/')).toMatchObject({ ok: false, reason: 'ip' });
    expect(checkHost('localhost')).toMatchObject({ ok: false, reason: 'invalid' });
    expect(checkHost('intranet')).toMatchObject({ ok: false, reason: 'invalid' });
    expect(checkHost('ftp://example.com')).toMatchObject({ ok: false, reason: 'scheme' });
    expect(checkHost('exa mple.com')).toMatchObject({ ok: false, reason: 'invalid' });
    expect(checkHost('-bad.example.com')).toMatchObject({ ok: false, reason: 'invalid' });
    expect(checkHost('example.c0m')).toMatchObject({ ok: false, reason: 'invalid' });
  });

  it('gives every refusal a message to show beside the field', () => {
    for (const input of ['', '10.0.0.1', 'localhost', 'mailto:x@example.com']) {
      const r = checkHost(input);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.message.length).toBeGreaterThan(10);
    }
  });

  it('accepts any generated domain and returns it lower-cased (property)', () => {
    fc.assert(
      fc.property(
        fc.domain(),
        fc.constantFrom('', 'https://', 'http://'),
        fc.webPath(),
        (d, scheme, path) => {
          if (!/\.[a-z]{2,}$/i.test(d)) return true;
          const r = checkHost(`${scheme}${d}${scheme ? path : ''}`);
          return r.ok && r.host === new URL(`https://${d}`).hostname;
        },
      ),
    );
  });

  it('refuses any IPv4 address (property)', () => {
    fc.assert(fc.property(fc.ipV4(), (ip) => checkHost(ip).ok === false));
  });
});

/**
 * A label's rule (1 to 63 letters, digits or hyphens, no hyphen first or last), held without a
 * lookbehind: Safari before 16.4 cannot parse one, and the module then fails to load, taking the
 * audit form with it (Sentry CRAWLMOUSE-W, iPad iOS 15.8).
 */
describe('a label, as Safari before 16.4 can parse it', () => {
  const host = (label: string) => checkHost(`${label}.com`).ok;
  const spec = (label: string) =>
    label.length >= 1 &&
    label.length <= 63 &&
    /^[a-z0-9-]*$/.test(label) &&
    !label.startsWith('-') &&
    !label.endsWith('-') &&
    // A label starting `xn--` is an IDNA A-label: its rest must be valid Punycode, or the URL
    // parser refuses the address and no crawler could request it (`xn--0` is not).
    (!label.startsWith('xn--') || domainToASCII(label) === label);

  it('takes 1 and 63 characters, and refuses 64', () => {
    expect(host('a')).toBe(true);
    expect(host('a'.repeat(63))).toBe(true);
    expect(host('a'.repeat(64))).toBe(false);
  });

  it('refuses a hyphen first or last, and takes one inside', () => {
    expect(host('-a')).toBe(false);
    expect(host('a-')).toBe(false);
    expect(host('-')).toBe(false);
    expect(host('a-b')).toBe(true);
    expect(host('a--b')).toBe(true);
  });

  it('takes a Punycode label and refuses an `xn--` label that is not one', () => {
    expect(host('xn--bcher-kva')).toBe(true);
    expect(host('xn--0')).toBe(false);
    expect(host('xn--')).toBe(false);
  });

  it('accepts exactly the labels the rule describes, over generated labels', () => {
    fc.assert(
      fc.property(fc.stringMatching(/^[a-z0-9-]{1,70}$/), (label) => host(label) === spec(label)),
      { numRuns: 2000, examples: [['xn--0'], ['xn--bcher-kva'], ['xn--ab-']] },
    );
  });

  it('is written without a lookbehind', () => {
    const source = readFileSync(join(__dirname, 'hostname.ts'), 'utf8');
    expect(source).not.toMatch(/\(\?<[=!]/);
  });
});
