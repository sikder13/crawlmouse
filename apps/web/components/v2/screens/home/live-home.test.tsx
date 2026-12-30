/**
 * The v2 home as a route will mount it (CC-22b D10), and what `app/page.tsx` may reach: the v1
 * home's module imports no v2 module, statically or through `import()`, because a production
 * build links a v2 screen's stylesheets on each page whose module can reach it.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

// The page reads the Goal 1 switch (lib/feature-switch.ts), which imports 'server-only'.
vi.mock('server-only', () => ({}));

vi.mock('@/components/analytics/TrackView', () => ({
  TrackView: ({ event }: { event: string }) => <i data-event={event} />,
}));
vi.mock('@/components/analytics/ReferralCapture', () => ({
  ReferralCapture: () => <i data-referral="" />,
}));

const WEB = join(__dirname, '../../../..');

async function liveHome(door: boolean) {
  vi.resetModules();
  vi.stubEnv('V2_ACCOUNT_DOOR', door ? '1' : '');
  const { LiveHome } = await import('./LiveHome');
  return renderToStaticMarkup(<LiveHome />);
}

afterEach(() => vi.unstubAllEnvs());

describe('LiveHome', () => {
  it('is the Home screen with one heading, the home_viewed event and the referral capture', async () => {
    const markup = await liveHome(true);
    expect(markup.match(/<h1/g)).toHaveLength(1);
    expect(markup).toContain('data-event="home_viewed"');
    expect(markup).toContain('data-referral=""');
    expect(markup.match(/Start the audit/g)!.length).toBeGreaterThanOrEqual(2);
    // Both "Start the audit" buttons are primary: the approved Home of 7 Dec (note 058, ruling 1).
    expect(markup.match(/data-v2-primary=""/g)).toHaveLength(2);
  }, 60_000);

  it('links nowhere that is not a page: no "#", and the plan buttons lead to Sign-up while the door is open', async () => {
    const open = await liveHome(true);
    expect(open).not.toContain('href="#"');
    // The header's account button, Free's and Pro's.
    expect(open.match(/href="\/signup"/g)).toHaveLength(3);
    expect(open).toContain('Create a free account');
    expect(open).not.toContain('Start a 14-day trial');
    const shut = await liveHome(false);
    expect(shut).not.toContain('href="#"');
    expect(shut).not.toContain('href="/signup"');
    expect(shut).not.toContain('Create a free account');
  }, 60_000);

  // S-644: the page is static, so `preview` cannot show it to one person and leaves it as it was.
  it('V2_DIRECT_BUY: the buy buttons for everyone at "1", and the page as it was otherwise', async () => {
    for (const flag of ['V2_BILLING', 'V2_AGENCY_SALES', 'V2_CHECKS_PUBLIC']) vi.stubEnv(flag, '1');
    const off = await liveHome(true);
    expect(off).not.toMatch(/Buy (?:Pro|Agency)|\/refunds/);
    vi.stubEnv('V2_DIRECT_BUY', 'preview');
    expect(await liveHome(true)).toBe(off);
    vi.stubEnv('V2_DIRECT_BUY', '1');
    const on = await liveHome(true);
    for (const text of [
      'Start with 14 days of Pro',
      'Buy Pro, $19 a month',
      'or $190 a year, two months free',
      'Start a 14-day trial',
      'Buy Agency, $99 a month',
      'or $990 a year, two months free',
    ])
      expect(on).toContain(text);
    expect(on.match(/data-v2-primary=""/g)).toHaveLength(2);
  }, 60_000);
});

describe('app/page.tsx', () => {
  const source = readFileSync(join(WEB, 'app/page.tsx'), 'utf8');

  it('reaches no v2 module, by import or by import()', () => {
    const reached = [...source.matchAll(/(?:from\s+|import\(\s*)'([^']+)'/g)].map((m) => m[1]!);
    expect(reached.length).toBeGreaterThan(5);
    expect(reached.filter((m) => /components\/v2|styles\/v2|lib\/v2/.test(m))).toEqual([]);
  });

  // main's file, pinned by content so the test needs no git ref (a shallow CI checkout has no origin/main).
  // The pin was taken at origin/main 607bb19a; when main's home changes, recompute it with
  //   git show origin/main:apps/web/app/page.tsx | sha256sum
  const MAIN_SHA256 = 'c987aca3369ee19b6d83c252f120abcca1fe300d5f41e9b5b01e78cfc28b2966';

  it('is the file main has', () => {
    expect(createHash('sha256').update(source).digest('hex')).toBe(MAIN_SHA256);
  });
});
