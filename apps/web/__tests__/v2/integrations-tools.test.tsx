/**
 * Settings › Integrations with V2_WEBHOOKS_AND_DEPLOY_HOOKS on (issue #767), press by press. The live
 * page and the two live settings routes run over PGlite with every migration applied, each as the
 * signed-in person, so row security, the roles and the Vault functions answer. A press's `fetch` goes to
 * the route, `router.refresh()` reads the page again, and `reload` opens it in a new document root. DNS
 * and the outgoing POST are the only stand-ins.
 */
import type { PGlite } from '@electric-sql/pglite';
import { JSDOM } from 'jsdom';
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PostWebhook } from '@/lib/v2/monitor/webhook-post';

const h = vi.hoisted(() => ({
  db: null as unknown as PGlite,
  user: null as { id: string; email: string } | null,
  chosen: null as string | null,
  post: null as unknown as PostWebhook,
  dns: [] as string[],
  tests: 0,
  refresh: () => {},
}));

vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === 'cm_account' && h.chosen !== null ? { name, value: h.chosen } : undefined,
  }),
}));
vi.mock('next/navigation', () => ({
  usePathname: () => '/settings/integrations',
  useRouter: () => ({ refresh: () => h.refresh() }),
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
  notFound: () => {
    throw new Error('not found');
  },
}));
vi.mock('@/lib/supabase/server', () => ({ supabaseServer: async () => sessionOver(h.db, h.user) }));
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => adminOver(h.db) }));
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: async (_key: string, limit: number) => ({ allowed: (h.tests += 1) <= limit }),
}));
vi.mock('@/lib/v2/monitor/webhook-post', async (original) => {
  const real = await original<typeof import('@/lib/v2/monitor/webhook-post')>();
  return { ...real, hostResolver: () => real.hostResolver(async () => h.dns) };
});
vi.mock('@/lib/v2/monitor/webhook-wiring', async (original) => {
  const real = await original<typeof import('@/lib/v2/monitor/webhook-wiring')>();
  return {
    ...real,
    webhookDeps: (...args: Parameters<typeof real.webhookDeps>) => ({
      ...real.webhookDeps(...args),
      post: ((...a) => h.post(...a)) as PostWebhook,
      scheduler: { schedule: async () => undefined },
      log: () => undefined,
    }),
  };
});

import { applyAllMigrations, freshDb } from '../helpers/pglite-migrations';
import IntegrationsPage from '@/app/(account)/settings/integrations/page';
import * as webhookRoute from '@/app/api/integrations/webhook/route';
import * as hookRoute from '@/app/api/sites/[id]/deploy-hook/route';
import { WEBHOOK_COPY } from '@/lib/v2/copy/integrations';
import { parseSiteHook } from '@/lib/v2/account/site-deploy-hook';
import {
  addSeat,
  adminOver,
  keptSite,
  makePaid,
  person,
  scopeWorld,
  sessionOver,
  type Person,
  type ScopeWorld,
} from '@/lib/v2/account/sites-test-support';
import { hashToken } from '@/lib/v2/account/tokens';

const ORIGIN = 'https://crawlmouse.com';
const HOOK = 'https://hooks.receiver.example/in/pathCanary?k=queryCanary';
const PUBLIC_IP = '93.184.216.34';
/** A signing secret, and an address with its token, as the routes make them. */
const SECRET = /cmwh_[\w-]{43}/;
const ADDRESS = /\/api\/hooks\/deploy\/[0-9a-f-]{36}\.[\w-]{43}/;

let w: ScopeWorld;
let scoped: Person;
beforeAll(async () => {
  h.db = await freshDb();
  await applyAllMigrations(h.db);
  w = await scopeWorld(h.db);
  scoped = await person(h.db, 'scoped');
  await addSeat(h.db, w.accountId, scoped, 'account_manager', [w.site1.id]);
}, 300_000);
afterAll(async () => h.db?.close());

let root: Root;
let host: HTMLDivElement;
/** Each request a press sent, and all that was logged. */
let sent: { url: string; method: string; body: unknown; status: number }[];
let logged: unknown[];
/** Answers in place of the routes, when a test sets it. */
let instead: (() => Promise<Response>) | null;

function as(p: Pick<Person, 'id' | 'email'>, accountId: string | null = null) {
  h.user = { id: p.id, email: p.email };
  h.chosen = accountId;
}

type Handler = (req: Request, ctx: { params: Promise<{ id: string }> }) => Promise<Response>;
async function toRoute(url: string, init: RequestInit = {}): Promise<Response> {
  const method = init.method ?? 'GET';
  const req = new Request(`${ORIGIN}${url}`, {
    method,
    headers: { ...(init.headers as Record<string, string>), origin: ORIGIN },
    body: init.body as string,
  });
  const site = /^\/api\/sites\/([^/]+)\/deploy-hook$/.exec(url)?.[1];
  if (site === undefined && url !== '/api/integrations/webhook') throw new Error(`no route ${url}`);
  const route = (site === undefined ? webhookRoute : hookRoute) as unknown as Record<
    string,
    Handler
  >;
  const res = await (instead
    ? instead()
    : route[method]!(req, { params: Promise.resolve({ id: site ?? '' }) }));
  sent.push({ url, method, body: JSON.parse(String(init.body)), status: res.status });
  return res;
}

const page = () => IntegrationsPage({ searchParams: Promise.resolve({}) }) as Promise<ReactElement>;

/** The page read again into the same tree, as `router.refresh()` does. */
async function refreshed() {
  const el = await page();
  await act(async () => root.render(el));
}
/** The page opened anew: nothing a component held is left. */
async function reload() {
  await act(async () => root.unmount());
  root = createRoot(host);
  await refreshed();
}

let reads: Promise<void>[];
beforeEach(() => {
  for (const [name, value] of Object.entries({
    V2_CHECKS_PUBLIC: '1',
    V2_WEBHOOKS_AND_DEPLOY_HOOKS: '1',
    V2_SPRINT_PREVIEW_USERS: '',
    V2_AGENCY_TODAY: '',
    V2_HIDE_FEATURES: '',
    NEXT_PUBLIC_BASE_URL: ORIGIN,
    TRIAL_LEDGER_PEPPER: 'p'.repeat(32),
  }))
    vi.stubEnv(name, value);
  sent = [];
  logged = [];
  reads = [];
  instead = null;
  h.tests = 0;
  h.dns = [PUBLIC_IP];
  h.post = async () => ({ ok: true, httpStatus: 200 });
  h.refresh = () => void reads.push(refreshed());
  for (const m of ['log', 'info', 'warn', 'error'] as const)
    vi.spyOn(console, m).mockImplementation((...a) => void logged.push(...a));
  // One browser window a test, beside Node's own Request, Response and URL, which the routes use.
  const { window } = new JSDOM('', {
    url: `${ORIGIN}/settings/integrations`,
    pretendToBeVisual: true,
  });
  vi.stubGlobal('window', window);
  for (const name of [
    'document',
    'localStorage',
    'sessionStorage',
    'FormData',
    'HTMLInputElement',
    'requestAnimationFrame',
    'cancelAnimationFrame',
  ] as const)
    vi.stubGlobal(name, window[name]);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('fetch', toRoute);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const webhook = () => host.querySelector<HTMLElement>('[data-v2-integration="webhook"]');
const keptCard = () => host.querySelector<HTMLElement>('[data-v2-integration="kept-webhook"]');
const hooks = () => host.querySelector<HTMLElement>('[data-v2-integration="deploy-hook"]');
const text = (el: Element | null) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
const said = (el: Element | null) => text(el!.querySelector('p[role="status"]'));
const once = (el: Element | null) => el!.querySelector('[data-v2-shown-once] code')?.textContent;
const pill = (el: Element | null) =>
  el!.querySelector('[data-v2-pill]')!.getAttribute('data-v2-pill');
const row = (name: string) =>
  [...hooks()!.querySelectorAll('tbody tr')].find((r) => text(r.querySelector('th')) === name)!;
const box = () => webhook()!.querySelector<HTMLInputElement>('[name="includeRecovery"]')!;
const url = () => webhook()!.querySelector<HTMLInputElement>('[name="url"]')!;
const labels = (el: Element) => [...el.querySelectorAll('button')].map(text);
async function press(el: Element, label: string) {
  const button = [...el.querySelectorAll('button')].find((b) => text(b).startsWith(label));
  if (!button) throw new Error(`no button ${label} among ${labels(el).join(' | ')}`);
  await act(async () => button.click());
  // The request, then the page's own read after it.
  await vi.waitFor(
    async () => {
      await act(async () => void (await Promise.all(reads)));
      expect(host.querySelector('[aria-busy="true"]')).toBeNull();
    },
    { timeout: 10_000 },
  );
}
const tick = (el: HTMLInputElement) => act(async () => el.click());
/** Everything a script or a person could find of the page: its markup, the stores and the log. */
const everywhere = () =>
  [
    host.innerHTML,
    JSON.stringify({ ...localStorage }),
    JSON.stringify({ ...sessionStorage }),
    document.cookie,
    window.location.href,
    JSON.stringify(logged.map(String)),
  ].join('\n');

async function account(tier: 'pro' | 'agency' | 'free' = 'pro') {
  const owner = await person(h.db, 'tools');
  if (tier !== 'free') await makePaid(h.db, owner.accountId, tier);
  const site = await keptSite(h.db, owner.accountId);
  as(owner);
  return { owner, site };
}
const stored = async (accountId: string) =>
  (
    await h.db.query<{ include_recovery: boolean; enabled: boolean; url_host: string }>(
      `select include_recovery, enabled, url_host from public.webhook_destinations where account_id = $1`,
      [accountId],
    )
  ).rows;
/** The account's paid plan ends; what it stored stays. */
const toFree = (accountId: string) =>
  h.db.query(
    `update public.accounts set state = 'free', tier = 'free', current_subscription_id = null,
       site_limit = 1, seat_limit = 1, competitor_limit = 0,
       state_history = state_history || jsonb_build_array(jsonb_build_object('state', 'free', 'since',
         greatest(now(), (state_history -> -1 ->> 'since')::timestamptz + interval '1 millisecond')::text))
     where id = $1`,
    [accountId],
  );
const activeHooks = async (siteId: string) =>
  (
    await h.db.query<{ token_hash: string }>(
      `select token_hash from public.deploy_hooks where site_id = $1 and revoked_at is null`,
      [siteId],
    )
  ).rows;

async function savedWebhook() {
  const a = await account();
  await refreshed();
  url().value = HOOK;
  await press(webhook()!, 'Save webhook');
  return { ...a, secret: once(webhook())! };
}

describe('the outgoing webhook', () => {
  it('is saved, and its signing secret is shown in that answer and never again', async () => {
    const { owner } = await account();
    await refreshed();
    expect(text(webhook()!.querySelector('h2'))).toBe(
      'Webhook for Zapier, Make, n8n and your own tools',
    );
    expect(text(webhook())).toContain('Not connected');
    expect(labels(webhook()!)).toEqual(['Save webhook']);

    url().value = HOOK;
    await press(webhook()!, 'Save webhook');
    expect(sent).toEqual([
      {
        url: '/api/integrations/webhook',
        method: 'PUT',
        body: { url: HOOK, includeRecovery: true },
        status: 201,
      },
    ]);
    expect(await stored(owner.accountId)).toEqual([
      { include_recovery: true, enabled: true, url_host: 'hooks.receiver.example' },
    ]);
    const secret = once(webhook())!;
    expect(secret).toMatch(SECRET);
    expect(webhook()!.querySelector('code')!.className).toContain('ph-no-capture');
    expect(said(webhook())).toBe(WEBHOOK_COPY.said.created);
    expect(pill(webhook())).toBe('ok');
    expect(url().value).toBe('');
    // It is on the page alone, and the address is not on it at all.
    expect(everywhere().split(secret)).toHaveLength(2);
    expect(everywhere()).not.toContain('Canary');

    await reload();
    expect(once(webhook())).toBeUndefined();
    expect(everywhere()).not.toMatch(SECRET);
    expect(text(webhook())).toContain('hooks.receiver.example that ends in nary');
    expect(everywhere()).not.toContain('Canary');
  });

  it.each([true, false])(
    'shows the saved include_recovery %s on load, after a save and after a reload',
    async (first) => {
      const { owner } = await account();
      await refreshed();
      url().value = HOOK;
      if (!first) await tick(box());
      await press(webhook()!, 'Save webhook');
      expect(box().checked).toBe(first);
      expect((await stored(owner.accountId))[0]!.include_recovery).toBe(first);
      await reload();
      expect(box().checked).toBe(first);

      // An ordinary save: the other choice, the address left as it is, and no secret in the answer.
      await tick(box());
      await press(webhook()!, 'Save changes');
      expect(sent.at(-1)).toMatchObject({ body: { includeRecovery: !first }, status: 200 });
      expect(said(webhook())).toBe(WEBHOOK_COPY.said.changed);
      expect(box().checked).toBe(!first);
      expect(once(webhook())).toBeUndefined();
      expect((await stored(owner.accountId))[0]!.include_recovery).toBe(!first);
      await reload();
      expect(box().checked).toBe(!first);
      expect(everywhere()).not.toMatch(SECRET);
    },
  );

  it('an ordinary save puts away the secret the page still showed', async () => {
    const { secret } = await savedWebhook();
    expect(everywhere()).toContain(secret);
    await press(webhook()!, 'Save changes');
    expect(everywhere()).not.toContain(secret);
  });

  it('a page the browser keeps for Back comes back without the secret', async () => {
    const { secret } = await savedWebhook();
    await act(async () => void window.dispatchEvent(new window.Event('pagehide')));
    expect(everywhere()).not.toContain(secret);
  });

  it('replaces the secret after a second press, and shows the new one once', async () => {
    const { secret } = await savedWebhook();
    await press(webhook()!, 'Replace signing secret');
    expect(sent).toHaveLength(1);
    await press(webhook()!, 'Keep it');
    expect(sent).toHaveLength(1);
    await press(webhook()!, 'Replace signing secret');
    await press(webhook()!, 'Replace it');
    expect(sent.at(-1)).toMatchObject({ method: 'PUT', body: { rotateSecret: true }, status: 200 });
    const next = once(webhook())!;
    expect(next).toMatch(SECRET);
    expect(next).not.toBe(secret);
    expect(everywhere()).not.toContain(secret);
    await press(webhook()!, 'I have copied it');
    expect(everywhere()).not.toMatch(SECRET);
    await reload();
    expect(everywhere()).not.toMatch(SECRET);
  });

  it('sends a test, and says it was delivered', async () => {
    await savedWebhook();
    expect(text(webhook())).toContain('No message has been delivered yet.');
    await press(webhook()!, 'Send a test');
    expect(sent.at(-1)).toMatchObject({ method: 'POST', body: {}, status: 200 });
    expect(said(webhook())).toBe('The test was delivered.');
    expect(text(webhook())).toMatch(/Last message delivered \w{3} \d+ \w+, \d\d:\d\d \S+\./);
    expect(pill(webhook())).toBe('ok');
  });

  it('says why a test failed, and shows it as the webhook’s state after a reload', async () => {
    await savedWebhook();
    h.post = async () => ({
      ok: false,
      httpStatus: 500,
      reason: 'http_error',
      errorCode: 'http_500',
    });
    await press(webhook()!, 'Send a test');
    expect(sent.at(-1)!.status).toBe(502);
    expect(said(webhook())).toBe(
      'The test was not delivered. The address answered with an error. We will try it again in a minute.',
    );
    await reload();
    expect(pill(webhook())).toBe('bad');
    expect(text(webhook())).toContain('The last message did not arrive: the address answered 500.');
  });

  it('says so when webhook storage is unavailable, for a test and for a save', async () => {
    await savedWebhook();
    instead = async () =>
      Response.json({ code: 'webhook_storage_unavailable', message: 'x' }, { status: 503 });
    for (const label of ['Send a test', 'Save changes']) {
      await press(webhook()!, label);
      expect(said(webhook())).toBe(
        'Webhooks cannot be saved or sent right now. Nothing was changed. Try again later.',
      );
    }
  });

  it('says so when no answer comes, or the day’s tests are used', async () => {
    await savedWebhook();
    h.tests = 10;
    await press(webhook()!, 'Send a test');
    expect(sent.at(-1)!.status).toBe(429);
    expect(said(webhook())).toContain('ten tests a day');
    instead = async () => {
      throw new TypeError('network');
    };
    await press(webhook()!, 'Send a test');
    expect(said(webhook())).toContain('We got no clear answer');
  });

  it('refuses an address it cannot use, in the route’s words, and keeps what was typed', async () => {
    const { owner } = await account();
    await refreshed();
    url().value = 'http://hooks.receiver.example/in';
    await press(webhook()!, 'Save webhook');
    expect(said(webhook())).toBe('The address must start with https://.');
    expect(url().getAttribute('aria-invalid')).toBe('true');
    expect(url().value).toBe('http://hooks.receiver.example/in');
    expect(await stored(owner.accountId)).toEqual([]);
  });

  it('is removed after a second press', async () => {
    const { owner } = await savedWebhook();
    await press(webhook()!, 'Remove');
    expect(await stored(owner.accountId)).toHaveLength(1);
    await press(webhook()!, 'Remove it');
    expect(sent.at(-1)).toMatchObject({ method: 'DELETE', status: 200 });
    expect(await stored(owner.accountId)).toEqual([]);
    expect(said(webhook())).toBe(WEBHOOK_COPY.said.removed);
    expect(everywhere()).not.toMatch(SECRET);
    await reload();
    expect(labels(webhook()!)).toEqual(['Save webhook']);
  });

  it('one that is off offers to be turned on, and no test', async () => {
    const { owner } = await savedWebhook();
    await h.db.query(
      `update public.webhook_destinations set enabled = false where account_id = $1`,
      [owner.accountId],
    );
    await reload();
    expect(text(webhook())).toContain('Nothing is sent now.');
    expect(labels(webhook()!).some((l) => l.startsWith('Send a test'))).toBe(false);
    await press(webhook()!, 'Turn it on');
    expect((await stored(owner.accountId))[0]!.enabled).toBe(true);
    expect(pill(webhook())).toBe('ok');
  });

  it('two presses before the page is drawn again send one request', async () => {
    await savedWebhook();
    const button = [...webhook()!.querySelectorAll('button')].find((b) =>
      text(b).startsWith('Send a test'),
    )!;
    await act(async () => {
      button.click();
      button.click();
    });
    await vi.waitFor(() => expect(said(webhook())).toBe('The test was delivered.'));
    await act(async () => void (await Promise.all(reads)));
    expect(sent.filter((s) => s.method === 'POST')).toHaveLength(1);
  });
});

describe('the deploy hooks', () => {
  it('has the approved columns, and creates an address shown in that answer and never again', async () => {
    const { site } = await account();
    await refreshed();
    expect([...hooks()!.querySelectorAll('thead th')].map(text)).toEqual([
      'Site',
      'Private address',
      'Last call',
    ]);
    expect(text(row(site.host))).toContain('never called');
    await press(row(site.host), 'Create an address');
    expect(sent).toEqual([
      { url: `/api/sites/${site.id}/deploy-hook`, method: 'POST', body: {}, status: 201 },
    ]);
    const address = once(hooks())!;
    expect(address).toMatch(ADDRESS);
    const { token } = parseSiteHook(address.split('/').at(-1)!)!;
    const [kept] = await activeHooks(site.id);
    expect(kept!.token_hash).toBe(hashToken(token));
    expect(everywhere().split(token)).toHaveLength(2);
    expect(everywhere()).not.toContain(kept!.token_hash);

    await reload();
    expect(once(hooks())).toBeUndefined();
    expect(text(row(site.host))).toContain(`${ORIGIN}/api/hooks/deploy/••••••••`);
    expect(everywhere()).not.toContain(token);
    expect(everywhere()).not.toContain(kept!.token_hash);
    expect(text(hooks())).toContain('1 of 1 site');
  });

  it('says an address is ready only while that address is shown', async () => {
    const { owner, site } = await account('agency');
    const second = await keptSite(h.db, owner.accountId);
    await refreshed();
    const ready = (name: string) => `The address for ${name} is ready.`;
    await press(row(site.host), 'Create an address');
    expect(said(hooks())).toBe(ready(site.host));
    await press(row(site.host), 'I have copied it');
    expect(once(hooks())).toBeUndefined();
    expect(said(hooks())).toBe('');

    // Hiding one site's address leaves what is said of another's.
    await press(row(site.host), 'Replace');
    await press(row(site.host), 'Replace it');
    expect(said(hooks())).toBe(`The address for ${site.host} is replaced.`);
    await press(row(second.host), 'Create an address');
    await press(row(site.host), 'I have copied it');
    expect(said(hooks())).toBe(ready(second.host));

    // Deleted while it is shown, and left by Back: neither leaves it said to be ready.
    await press(row(second.host), 'Delete');
    await press(row(second.host), 'Delete it');
    expect(text(hooks())).not.toContain(ready(second.host));
    expect(said(hooks())).toBe(`The address for ${second.host} is deleted.`);
    await press(row(second.host), 'Create an address');
    await act(async () => void window.dispatchEvent(new window.Event('pagehide')));
    expect(said(hooks())).toBe('');
  });

  it('replaces an address after a second press, then deletes it', async () => {
    const { site } = await account();
    await refreshed();
    await press(row(site.host), 'Create an address');
    const first = once(hooks())!;
    await press(row(site.host), 'Replace');
    expect(sent).toHaveLength(1);
    await press(row(site.host), 'Replace it');
    expect(sent.at(-1)).toMatchObject({ method: 'PUT', status: 200 });
    const second = once(hooks())!;
    expect(second).toMatch(ADDRESS);
    expect(second).not.toBe(first);
    expect(everywhere()).not.toContain(first);
    await press(hooks()!, 'I have copied it');
    expect(everywhere()).not.toMatch(ADDRESS);

    await press(row(site.host), 'Delete');
    await press(row(site.host), 'Delete it');
    expect(sent.at(-1)).toMatchObject({ method: 'DELETE', status: 200 });
    expect(await activeHooks(site.id)).toEqual([]);
    expect(said(hooks())).toBe(`The address for ${site.host} is deleted.`);
    expect(labels(row(site.host))).toEqual([`Create an address for ${site.host}`]);
  });

  it('counts a new address at once, and once it is hidden shows the calls made to it since', async () => {
    const { site } = await account();
    await refreshed();
    expect(text(hooks())).toContain('0 of 1 site');
    await press(row(site.host), 'Create an address');
    expect(once(hooks())).toMatch(ADDRESS);
    expect(text(hooks())).toContain('1 of 1 site');
    expect(text(row(site.host))).toContain('never called');
    await h.db.query(
      `update public.deploy_hooks set last_fired_at = '2026-12-23T19:12:00Z' where site_id = $1`,
      [site.id],
    );
    await press(row(site.host), 'I have copied it');
    expect(everywhere()).not.toMatch(ADDRESS);
    expect(text(row(site.host))).toContain('Wed 23 Dec, 19:12 UTC');
    await press(row(site.host), 'Delete');
    await press(row(site.host), 'Delete it');
    expect(text(hooks())).toContain('0 of 1 site');
  });

  it('shows the last call from the stored time, in the account’s zone', async () => {
    const { owner, site } = await account();
    await refreshed();
    await press(row(site.host), 'Create an address');
    await h.db.query(
      `update public.deploy_hooks set last_fired_at = '2026-12-23T19:12:00Z' where site_id = $1`,
      [site.id],
    );
    await h.db.query(`update public.accounts set timezone = 'America/New_York' where id = $1`, [
      owner.accountId,
    ]);
    await reload();
    expect(text(row(site.host))).toContain('Wed 23 Dec, 14:12 EST');
    expect(text(row(site.host))).not.toContain('never called');
  });

  it('says so when another tab made the address first, and shows what is stored after a reload', async () => {
    const { site } = await account();
    await refreshed();
    await toRoute(`/api/sites/${site.id}/deploy-hook`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    await press(row(site.host), 'Create an address');
    expect(sent.at(-1)!.status).toBe(409);
    expect(said(hooks())).toBe('This site already has an address. Reload this page to see it.');
    await reload();
    expect(text(row(site.host))).toContain('••••••••');
  });

  it('with no site, says to add one and draws no table', async () => {
    const owner = await person(h.db, 'bare');
    await makePaid(h.db, owner.accountId, 'pro');
    as(owner);
    await refreshed();
    expect(text(hooks())).toContain('Add a site first');
    expect(hooks()!.querySelector('table')).toBeNull();
  });
});

describe('who sees what', () => {
  it('an agency’s owner and manager see both; another account’s site is on neither', async () => {
    const other = await keptSite(h.db, w.stranger.accountId);
    for (const who of [w.owner, w.manager]) {
      as(who, w.accountId);
      await reload();
      expect(webhook()).not.toBeNull();
      expect(text(row(w.site1.host))).toContain('Create an address');
      expect(text(row(w.site2.host))).toContain('Create an address');
      expect(host.innerHTML).not.toContain(other.host);
    }
  });

  it('a manager scoped to one client sees that site alone, and nothing of the account’s webhook', async () => {
    as(w.owner, w.accountId);
    await refreshed();
    url().value = HOOK;
    await press(webhook()!, 'Save webhook');
    await press(row(w.site2.host), 'Create an address');
    as(scoped, w.accountId);
    await reload();
    expect(webhook()).toBeNull();
    expect(host.innerHTML).not.toContain('hooks.receiver.example');
    expect([...hooks()!.querySelectorAll('tbody th')].map(text)).toEqual([w.site1.host]);
    expect(host.innerHTML).not.toContain(w.site2.host);
    expect(text(hooks())).toContain('0 of 1 site');
    expect(everywhere()).not.toMatch(SECRET);
  });

  it('a developer gets the 404', async () => {
    as(w.developer, w.accountId);
    await expect(page()).rejects.toThrow('not found');
  });

  it('an agency keeps its client table and its default channel beside them', async () => {
    vi.stubEnv('V2_AGENCY_TODAY', '1');
    as(w.owner, w.accountId);
    await refreshed();
    const titles = [...host.querySelectorAll('main h2')].map(text);
    expect(titles).toEqual([
      'Where each client’s alerts go',
      'Your default channel',
      'Webhook for Zapier, Make, n8n and your own tools',
      'Deploy hook',
      'Your own domain',
    ]);
    expect(host.querySelectorAll('main [data-v2-primary]').length).toBeLessThanOrEqual(1);
  });

  it('Free sees neither, as the routes refuse it both', async () => {
    await account('free');
    await refreshed();
    expect(keptCard()).toBeNull();
    expect(webhook()).toBeNull();
    expect(hooks()).toBeNull();
  });

  it('Free with an address kept from a paid plan can delete it, and nothing else', async () => {
    const { owner, site } = await account();
    await refreshed();
    await press(row(site.host), 'Create an address');
    await toFree(owner.accountId);
    await reload();
    expect(webhook()).toBeNull();
    expect(labels(row(site.host))).toEqual([`Delete the deploy hook of ${site.host}`]);
    await press(row(site.host), 'Delete');
    await press(row(site.host), 'Delete it');
    expect(await activeHooks(site.id)).toEqual([]);
    expect(hooks()).toBeNull();
  });

  it('Free with a webhook kept from a paid plan sees where it is, and can remove it', async () => {
    const { owner } = await savedWebhook();
    expect(keptCard()).toBeNull();
    await toFree(owner.accountId);
    await reload();
    expect(webhook()).toBeNull();
    expect(text(keptCard()!.querySelector('h2'))).toBe(
      'A webhook is still saved from your paid plan',
    );
    expect(text(keptCard())).toContain(
      'Alerts are not sent on Free. It is on hooks.receiver.example, ending in nary.',
    );
    expect(labels(keptCard()!)).toEqual(['Remove the webhook']);
    expect(keptCard()!.querySelectorAll('form, input, [data-v2-primary]')).toHaveLength(0);
    expect(everywhere()).not.toContain('Canary');

    sent = [];
    await press(keptCard()!, 'Remove');
    await press(keptCard()!, 'Keep it');
    expect(sent).toEqual([]);
    await press(keptCard()!, 'Remove');
    instead = async () => Response.json({ code: 'role_refused' }, { status: 403 });
    await press(keptCard()!, 'Remove it');
    expect(said(keptCard())).toBe('Your role cannot change this. Ask the account’s owner.');
    expect(await stored(owner.accountId)).toHaveLength(1);

    instead = null;
    await press(keptCard()!, 'Remove');
    await press(keptCard()!, 'Remove it');
    expect(sent.at(-1)).toEqual({
      url: '/api/integrations/webhook',
      method: 'DELETE',
      body: {},
      status: 200,
    });
    expect(await stored(owner.accountId)).toEqual([]);
    expect(keptCard()).toBeNull();
  });

  it('a webhook kept on Free is not shown with the switch off, nor to a manager', async () => {
    const { owner } = await account('agency');
    const manager = await person(h.db, 'kept-manager');
    await addSeat(h.db, owner.accountId, manager, 'account_manager');
    await refreshed();
    url().value = HOOK;
    await press(webhook()!, 'Save webhook');
    await toFree(owner.accountId);
    as(owner, owner.accountId);
    await reload();
    expect(keptCard()).not.toBeNull();
    as(manager, owner.accountId);
    await reload();
    expect(text(host.querySelector('h1'))).toBe('Integrations');
    expect(keptCard()).toBeNull();

    as(owner, owner.accountId);
    for (const value of ['', 'preview']) {
      vi.stubEnv('V2_WEBHOOKS_AND_DEPLOY_HOOKS', value);
      await reload();
      expect(keptCard()).toBeNull();
      expect(host.innerHTML).not.toContain('hooks.receiver.example');
    }
  });

  it('the database lets Free delete a webhook kept from a paid plan, and its two secrets go with it', async () => {
    const { owner } = await savedWebhook();
    const { rows } = await h.db.query<{ url: string; signing: string }>(
      `select url_vault_secret_id as url, signing_vault_secret_id as signing
         from public.webhook_destinations where account_id = $1`,
      [owner.accountId],
    );
    const secrets = async () =>
      (
        await h.db.query(`select id from vault.secrets where id in ($1, $2)`, [
          rows[0]!.url,
          rows[0]!.signing,
        ])
      ).rows.length;
    expect(await secrets()).toBe(2);
    await toFree(owner.accountId);
    const ask = async (method: string) => {
      const res = await toRoute('/api/integrations/webhook', {
        method,
        headers: { 'content-type': 'application/json' },
        body: method === 'PUT' ? '{"enabled":false}' : '{}',
      });
      return [res.status, await res.json()];
    };
    expect(await ask('PUT')).toEqual([402, { code: 'upgrade_required', gate: 'webhook' }]);
    expect(await secrets()).toBe(2);
    expect(await ask('DELETE')).toEqual([200, { webhook: null }]);
    expect(await stored(owner.accountId)).toEqual([]);
    expect(await secrets()).toBe(0);
  });

  it('in preview, a listed user id sees them and another person does not', async () => {
    vi.stubEnv('V2_WEBHOOKS_AND_DEPLOY_HOOKS', 'preview');
    vi.stubEnv('V2_SPRINT_PREVIEW_USERS', w.owner.id);
    as(w.owner, w.accountId);
    await refreshed();
    expect(webhook()).not.toBeNull();
    as(w.manager, w.accountId);
    await reload();
    expect(webhook()).toBeNull();
    expect(hooks()).toBeNull();
  });
});
