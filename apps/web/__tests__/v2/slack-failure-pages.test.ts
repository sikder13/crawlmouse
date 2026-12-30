/**
 * A failed lookup of the last Slack alert costs only its own line (note 029, item 1). `/alerts` and
 * Settings › Integrations read it after everything else on the page; when that read fails (the
 * webhook-URL RPC, or the `alert_events` read after it) the page still renders, Slack still reads as
 * connected, and what is logged is the read's name and error code: never the error's message, never
 * the URL. Each page's own export, as the account's owner, on PGlite with every migration applied,
 * as access-proof-pages.test.ts renders them.
 */
import type { PGlite } from '@electric-sql/pglite';
import type { SupabaseClient } from '@supabase/supabase-js';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyAllMigrations, freshDb } from '../helpers/pglite-migrations';
import {
  adminOver,
  scopeWorld,
  sessionOver,
  type ScopeWorld,
} from '../../lib/v2/account/sites-test-support';

const h = vi.hoisted(() => ({
  db: null as unknown as PGlite,
  user: null as { id: string; email: string } | null,
  chosen: null as string | null,
  fail: null as 'rpc' | 'read' | null,
  /** How many times the failing read was asked, so a case cannot pass by never reaching it. */
  asked: 0,
}));

vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === 'cm_account' && h.chosen !== null ? { name, value: h.chosen } : undefined,
  }),
  headers: async () => new Headers({ 'x-crawlmouse-v2-rewrite': '1' }),
}));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error('redirect'), { digest: `NEXT_REDIRECT;${to}` });
  },
  notFound: () => {
    throw Object.assign(new Error('not found'), { digest: 'NEXT_HTTP_ERROR_FALLBACK;404' });
  },
}));
vi.mock('@/lib/supabase/server', () => ({ supabaseServer: async () => sessionOver(h.db, h.user) }));
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => failing(adminOver(h.db)) }));

const PATH = 'T0PAGEPATH/B0PAGEPATH/pageCanary2468';
const URL = `https://hooks.slack.com/services/${PATH}`;
/** An error that carries the URL in every field, the worst a database or proxy could answer. */
const LOUD = { code: '57014', message: `failed for ${URL}`, details: URL, hint: URL };

/** The service-role client, with the read `h.fail` names answering LOUD. */
function failing(admin: SupabaseClient): SupabaseClient {
  return {
    rpc: (fn: string, args: unknown) => {
      if (h.fail === 'rpc' && fn === 'account_slack_webhook_url') {
        h.asked += 1;
        return Promise.resolve({ data: null, error: LOUD });
      }
      return admin.rpc(fn, args as never);
    },
    from: (table: string) => {
      if (h.fail !== 'read' || table !== 'alert_events') return admin.from(table);
      const builder: Record<string, unknown> = {};
      for (const m of ['select', 'eq', 'in', 'order', 'limit']) builder[m] = () => builder;
      builder.then = (ok: (v: unknown) => unknown) => {
        h.asked += 1;
        return Promise.resolve({ data: null, error: LOUD }).then(ok);
      };
      return builder;
    },
  } as unknown as SupabaseClient;
}

import AlertsPage from '@/app/alerts/(list)/page';
import IntegrationsPage from '@/app/(account)/settings/integrations/page';

let w: ScopeWorld;
beforeAll(async () => {
  h.db = await freshDb();
  await applyAllMigrations(h.db);
  w = await scopeWorld(h.db);
  await h.db.query(`select public.set_account_slack_webhook($1, $2)`, [w.accountId, URL]);
}, 300_000);
afterAll(async () => {
  await h.db?.close();
});

const logged: unknown[] = [];
beforeEach(() => {
  logged.length = 0;
  h.asked = 0;
  for (const m of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, m).mockImplementation((...a: unknown[]) => void logged.push(a));
  }
  vi.stubEnv('V2_CHECKS_PUBLIC', '1');
  vi.stubEnv('V2_BILLING', '1');
  vi.stubEnv('TRIAL_LEDGER_PEPPER', 'r'.repeat(40));
  vi.stubEnv('V2_HIDE_FEATURES', '');
  h.user = { id: w.owner.id, email: w.owner.email };
  h.chosen = w.accountId;
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  h.fail = null;
});

/** Every string in the value, at any depth (element props included); functions are skipped. */
function strings(v: unknown, out: string[] = [], seen = new Set<unknown>()): string[] {
  if (typeof v === 'string') out.push(v);
  else if (v && typeof v === 'object' && !seen.has(v)) {
    seen.add(v);
    for (const x of Object.values(v)) strings(x, out, seen);
  }
  return out;
}

/** Every object in the value, at any depth. */
function objects(v: unknown, out: Record<string, unknown>[] = [], seen = new Set<unknown>()) {
  if (v && typeof v === 'object' && !seen.has(v)) {
    seen.add(v);
    out.push(v as Record<string, unknown>);
    for (const x of Object.values(v)) objects(x, out, seen);
  }
  return out;
}

/**
 * The Slack line's state as each page draws it: the Alerts row (its fault and its reach, r5's
 * d1/research/v2-alerts.html rows), the Integrations card (its status pill).
 */
const SLACK_STATE: Record<string, (el: unknown) => unknown> = {
  '/alerts': (el) => {
    const row = objects(el).find((o) => o.label === 'Slack' && 'fault' in o);
    return row ? { fault: row.fault, scope: row.scope } : undefined;
  },
  '/settings/integrations': (el) =>
    objects(el).find((o) => o.key === 'slack' && typeof o.status === 'object')?.status,
};
const CONNECTED: Record<string, unknown> = {
  '/alerts': { fault: null, scope: 'every site' },
  '/settings/integrations': { state: 'ok', label: 'connected' },
};

const PAGES = {
  '/alerts': () => AlertsPage({ searchParams: Promise.resolve({}) } as never),
  '/settings/integrations': () => IntegrationsPage({ searchParams: Promise.resolve({}) }),
} as const;

describe.each(Object.keys(PAGES) as (keyof typeof PAGES)[])(
  '%s when the last Slack alert cannot be read',
  (page) => {
    it.each(['rpc', 'read'] as const)(
      'the %s failing: the page renders, Slack reads as connected, the code alone is logged',
      async (fail) => {
        h.fail = fail;
        const el = await PAGES[page]();
        // Not vacuous: the failing read was reached.
        expect(h.asked).toBe(1);
        const all = strings(el);
        expect(SLACK_STATE[page]!(el)).toEqual(CONNECTED[page]);
        expect(all.some((s) => /did not arrive|last alert failed/i.test(s))).toBe(false);
        const log = JSON.stringify(logged);
        expect(log).toContain('57014');
        expect(log).toContain(fail === 'rpc' ? 'account_slack_webhook_url' : 'alert_events');
        const haystack = JSON.stringify([log, all]);
        expect(haystack).not.toContain(PATH);
        expect(haystack).not.toContain('pageCanary2468');
        expect(log).not.toContain('failed for');
      },
    );

    it('with no read failing, nothing is logged about it (the cases above are told apart)', async () => {
      const el = await PAGES[page]();
      expect(SLACK_STATE[page]!(el)).toEqual(CONNECTED[page]);
      expect(JSON.stringify(logged)).not.toContain('57014');
    });
  },
);
