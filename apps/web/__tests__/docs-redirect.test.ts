import { unstable_getResponseFromNextConfig as respond } from 'next/experimental/testing/server';
import { describe, expect, it } from 'vitest';
import config from '../next.config.mjs';
import { FOOTER_COLUMNS } from '../components/v2/footer-links';

// `/docs` has no page: it goes to the help centre for good (issue #665). The answers below are Next's
// own reading of next.config.mjs. That `/docs` is not in the sitemap is pinned in
// seo-robots-sitemap-guard.test.ts.
const ORIGIN = 'https://crawlmouse.com';
const ask = async (path: string) => {
  const res = await respond({ url: `${ORIGIN}${path}`, nextConfig: config });
  return { status: res.status, location: res.headers.get('location') };
};

describe('/docs', () => {
  it('answers 308 to /help', async () => {
    expect(await ask('/docs')).toEqual({ status: 308, location: `${ORIGIN}/help` });
  });

  it('keeps the query string', async () => {
    expect((await ask('/docs?ref=x')).location).toBe(`${ORIGIN}/help?ref=x`);
  });

  it.each(['/docs/x', '/docsx', '/help', '/'])('leaves %s alone', async (path) => {
    expect(await ask(path)).toEqual({ status: 200, location: null });
  });

  it('is not in the footer', () => {
    const items = FOOTER_COLUMNS.flatMap((c) => c.items);
    expect(items.map((i) => ('href' in i ? i.href : undefined))).not.toContain('/docs');
    expect(items.map((i) => i.label)).not.toContain('Docs');
  });
});
