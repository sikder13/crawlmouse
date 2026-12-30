import { describe, expect, it } from 'vitest';
import { checkWebhookUrl, isPublicIp, WEBHOOK_URL_MAX } from './webhook-url';

const reasonOf = (url: string) => {
  const a = checkWebhookUrl(url);
  return a.ok ? 'accepted' : a.reason;
};

describe('a webhook URL', () => {
  it.each([
    ['https://hooks.example.com/a/b?c=d', 'https://hooks.example.com/a/b?c=d'],
    ['  HTTPS://Hooks.Example.COM  ', 'https://hooks.example.com/'],
    ['https://hooks.example.com:8443/x', 'https://hooks.example.com:8443/x'],
    ['https://bücher.example/x', 'https://xn--bcher-kva.example/x'],
    // Names that only look like an address or a local name.
    ['https://10.example.com/', 'https://10.example.com/'],
    ['https://127.0.0.1.example.com/', 'https://127.0.0.1.example.com/'],
    ['https://localhost.example.com/', 'https://localhost.example.com/'],
    ['https://mylocalhost.com/', 'https://mylocalhost.com/'],
    ['https://notinternal.com/', 'https://notinternal.com/'],
    ['https://arpa.com/', 'https://arpa.com/'],
  ])('%s is accepted, normalised', (input, url) => {
    expect(checkWebhookUrl(input)).toEqual({ ok: true, url });
  });

  it.each([
    'http://hooks.example.com/',
    'ftp://hooks.example.com/',
    'ws://hooks.example.com/',
    'file:///etc/passwd',
    'javascript:alert(1)',
    'data:text/plain,x',
    'httpss://hooks.example.com/',
  ])('%s is refused: not https', (url) => {
    expect(reasonOf(url)).toBe('not_https');
  });

  it.each([
    'https://user@hooks.example.com/',
    'https://user:pass@hooks.example.com/',
    'https://:pass@hooks.example.com/',
    'https://hooks.example.com@169.254.169.254/',
  ])('%s is refused: credentials', (url) => {
    expect(reasonOf(url)).toBe('credentials');
  });

  it.each(['', '   ', 'hooks.example.com', '/a/b', 'https://', 'https://?x', 'https://a b.com/'])(
    '%j is refused: not a URL',
    (url) => {
      expect(reasonOf(url)).toBe('not_a_url');
    },
  );

  it.each([
    'https:///hooks.example.com/x',
    'https:/hooks.example.com/x',
    'https:hooks.example.com/x',
    'https:\\\\hooks.example.com/x',
    'https://./',
  ])('%s is refused: no host', (url) => {
    expect(reasonOf(url)).toBe('no_host');
  });

  it.each([
    ['IPv4', 'https://93.184.216.34/'],
    ['IPv4 with a port', 'https://127.0.0.1:8443/'],
    ['IPv4 with a trailing dot', 'https://127.0.0.1./'],
    ['decimal', 'https://2130706433/'],
    ['octal', 'https://0177.0.0.1/'],
    ['hex', 'https://0x7f000001/'],
    ['hex parts', 'https://0x7f.0x0.0x0.0x1/'],
    ['short', 'https://127.1/'],
    ['zero', 'https://0/'],
    ['percent-encoded', 'https://%31%32%37.0.0.1/'],
    ['full-width digits', 'https://１２７.0.0.1/'],
    ['IPv6', 'https://[2606:4700:4700::1111]/'],
    ['IPv6 loopback', 'https://[::1]/'],
    ['IPv6 with a port', 'https://[::1]:8443/'],
    ['IPv4-mapped IPv6', 'https://[::ffff:169.254.169.254]/'],
  ])('an address in place of a name is refused: %s', (_, url) => {
    expect(reasonOf(url)).toBe('ip_address');
  });

  it.each([
    'https://localhost/',
    'https://LOCALHOST:3000/',
    'https://localhost./',
    'https://app.localhost/',
    'https://printer.local/',
    'https://metadata.google.internal/',
    'https://metadata.google.internal./',
    'https://router.home.arpa/',
    'https://home.arpa/',
    'https://intranet/',
    'https://intranet./',
    'https://com/',
  ])('%s is refused: a local name', (url) => {
    expect(reasonOf(url)).toBe('local_host');
  });

  it('is refused past its longest, as given and as normalised', () => {
    const base = 'https://hooks.example.com/';
    const longest = base + 'a'.repeat(WEBHOOK_URL_MAX - base.length);
    expect(checkWebhookUrl(longest)).toEqual({ ok: true, url: longest });
    expect(reasonOf(`${longest}a`)).toBe('too_long');
    // Each é is one character as given and six once percent-encoded.
    expect(reasonOf(base + 'é'.repeat(1000))).toBe('too_long');
  });
});

describe('a resolved address', () => {
  it.each([
    '8.8.8.8',
    '93.184.216.34',
    // The addresses either side of the refused blocks.
    '9.255.255.255',
    '11.0.0.0',
    '100.63.255.255',
    '100.128.0.0',
    '169.253.255.255',
    '169.255.0.0',
    '172.15.255.255',
    '172.32.0.0',
    '192.167.255.255',
    '192.169.0.0',
    '223.255.255.255',
    '2606:4700:4700::1111',
    '2001:4860:4860::8888',
  ])('%s is public', (ip) => {
    expect(isPublicIp(ip)).toBe(true);
  });

  it.each([
    ['loopback', ['127.0.0.1', '127.255.255.255', '::1', '0:0:0:0:0:0:0:1']],
    ['private 10/8', ['10.0.0.0', '10.255.255.255']],
    ['private 172.16/12', ['172.16.0.0', '172.31.255.255']],
    ['private 192.168/16', ['192.168.0.0', '192.168.255.255']],
    ['carrier-grade NAT', ['100.64.0.0', '100.100.100.200', '100.127.255.255']],
    ['link-local', ['169.254.0.0', '169.254.169.254', '169.254.255.255', 'fe80::1', 'febf::1']],
    ['link-local with a zone', ['fe80::1%eth0']],
    ['unspecified', ['0.0.0.0', '::']],
    ['multicast', ['224.0.0.1', '239.255.255.255', 'ff02::1']],
    ['broadcast and reserved', ['240.0.0.1', '255.255.255.255']],
    ['documentation', ['192.0.2.1', '198.51.100.1', '203.0.113.1', '2001:db8::1', '3fff::1']],
    ['unique local', ['fc00::1', 'fd12:3456:789a::1', 'fdff::1']],
    ['private inside NAT64 or 6to4', ['64:ff9b::10.0.0.1', '2002:a00:1::']],
    ['not an address', ['', 'localhost', '2130706433', '0x7f.1', '127.1', '010.0.0.1', '[::1]']],
  ])('is not public: %s', (_, ips) => {
    expect(ips.filter(isPublicIp)).toEqual([]);
  });

  it('is not public when IPv4-mapped, in each spelling, whatever it carries', () => {
    const mapped = [
      '::ffff:127.0.0.1',
      '::ffff:10.0.0.1',
      '::ffff:8.8.8.8',
      '::FFFF:8.8.8.8',
      '::ffff:808:808',
      '::ffff:0808:0808',
      '0:0:0:0:0:ffff:8.8.8.8',
      '0000:0000:0000:0000:0000:ffff:0808:0808',
      '0::ffff:8.8.8.8',
    ];
    expect(mapped.filter(isPublicIp)).toEqual([]);
  });
});
