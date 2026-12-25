import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import http from 'node:http';
import { gzipSync } from 'node:zlib';
import { safeFetch } from './safe-fetch.js';

let server: http.Server;
let baseUrl: string;

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const path = req.url ?? '/';
    if (path === '/hello') {
      res.setHeader('content-type', 'text/plain');
      res.end('hello world');
    } else if (path === '/redirect') {
      res.statusCode = 302;
      res.setHeader('location', `${baseUrl}/hello`);
      res.end();
    } else if (path === '/loop') {
      res.statusCode = 302;
      res.setHeader('location', `${baseUrl}/loop`);
      res.end();
    } else if (path === '/big') {
      res.setHeader('content-type', 'text/plain');
      res.end('x'.repeat(50_000));
    } else if (path === '/sitemap.xml.gz') {
      // Content-level gzip (no content-encoding header), as Yoast/WP emit.
      res.setHeader('content-type', 'application/gzip');
      res.end(gzipSync(Buffer.from('<urlset><url><loc>https://x.com/a</loc></url></urlset>')));
    } else {
      res.statusCode = 404;
      res.end('');
    }
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const addr = server.address() as { port: number };
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()));
});

describe('safeFetch', () => {
  it('fetches a basic body', async () => {
    const r = await safeFetch(`${baseUrl}/hello`, { bypassSsrf: true });
    expect(r.status).toBe(200);
    expect(r.body).toBe('hello world');
  });

  it('follows redirects and reports the final URL', async () => {
    const r = await safeFetch(`${baseUrl}/redirect`, { bypassSsrf: true });
    expect(r.status).toBe(200);
    expect(r.body).toBe('hello world');
    expect(r.finalUrl).toBe(`${baseUrl}/hello`);
  });

  it('aborts on a redirect loop past the cap', async () => {
    await expect(
      safeFetch(`${baseUrl}/loop`, { bypassSsrf: true, maxRedirects: 3 }),
    ).rejects.toThrow(/too many redirects/i);
  });

  it('enforces the body size cap', async () => {
    await expect(safeFetch(`${baseUrl}/big`, { bypassSsrf: true, maxBytes: 1000 })).rejects.toThrow(
      /exceeded/i,
    );
  });

  it('transparently decompresses a gzipped sitemap file', async () => {
    const r = await safeFetch(`${baseUrl}/sitemap.xml.gz`, { bypassSsrf: true });
    expect(r.body).toContain('<loc>https://x.com/a</loc>');
  });

  it('refuses to connect to a host that resolves to a private IP (no bypass)', async () => {
    await expect(
      safeFetch('http://internal.example/', { resolver: async () => ['10.0.0.1'] }),
    ).rejects.toThrow(/private|reserved/i);
  });

  it('sends GET unless asked for HEAD, and reads a HEAD response with an encoding and no body', async () => {
    const seen: string[] = [];
    const s = http.createServer((req, res) => {
      seen.push(req.method ?? '');
      res.setHeader('content-encoding', 'gzip');
      res.end(req.method === 'HEAD' ? undefined : gzipSync(Buffer.from('hi')));
    });
    await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
    const at = `http://127.0.0.1:${(s.address() as { port: number }).port}/`;
    try {
      const head = await safeFetch(at, { bypassSsrf: true, method: 'HEAD' });
      const get = await safeFetch(at, { bypassSsrf: true });
      expect([head.status, head.body, get.status, get.body]).toEqual([200, '', 200, 'hi']);
      expect(seen).toEqual(['HEAD', 'GET']);
    } finally {
      await new Promise<void>((r) => s.close(() => r()));
    }
  });

  it('holds a HEAD to the same SSRF guard: a private address and an IP literal are refused', async () => {
    await expect(
      safeFetch('http://internal.example/', {
        method: 'HEAD',
        resolver: async () => ['10.0.0.1'],
      }),
    ).rejects.toThrow(/private|reserved/i);
    await expect(safeFetch('http://169.254.169.254/', { method: 'HEAD' })).rejects.toThrow(
      /private|reserved/i,
    );
  });

  it('rejects disallowed schemes', async () => {
    await expect(
      safeFetch('file:///etc/passwd', { resolver: async () => ['8.8.8.8'] }),
    ).rejects.toThrow(/scheme/i);
  });
});
