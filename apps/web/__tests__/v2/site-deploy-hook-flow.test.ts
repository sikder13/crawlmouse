/**
 * Issue #763, end to end with lab-site data (shop.lab.crawlmouse.com): the owner creates the site's hook,
 * a deploy posts to the address the answer gave, the event it sends runs `crawlmouse.look.deploy`, and
 * the look is in the database with the change it saw. The routes, the function, the stores and the
 * wiring are the ones that ship. Inngest's queue and the site's robots.txt are stand-ins.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ db: null as unknown, userId: null as string | null }));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase/server', async () => {
  const { postgrestOver } = await import('../helpers/postgrest-pglite');
  return {
    supabaseServer: async () => ({
      ...postgrestOver(h.db as never, h.userId ? { as: { userId: h.userId } } : {}),
      auth: {
        getUser: async () => ({ data: { user: h.userId ? { id: h.userId } : null }, error: null }),
      },
    }),
  };
});
vi.mock('@/lib/supabase/admin', async () => {
  const { postgrestOver } = await import('../helpers/postgrest-pglite');
  return { supabaseAdmin: () => postgrestOver(h.db as never) };
});

import type { safeFetch } from '@crawlmouse/engine/v2/pipeline';
import { inngest } from '../../../../inngest/client';
import { createDeployLookFn } from '../../../../inngest/looks';
import { POST as deploy } from '../../app/api/hooks/deploy/[hook]/route';
import { DELETE, POST as create } from '../../app/api/sites/[id]/deploy-hook/route';
import { makeDeployLook } from '../../lib/v2/monitor/deploy-look';
import { deployLookDeps, robotsDeps } from '../../lib/v2/monitor/look-wiring';
import { robotsWork } from '../../lib/v2/monitor/robots-functions';
import { HOST, looksWorld, type LooksWorld } from '../../lib/v2/monitor/test-support/looks-world';

const ORIGIN = 'https://crawlmouse.com';
const T0 = Date.parse('2026-12-30T10:40:00.000Z');
const OPEN = 'User-agent: *\nDisallow: /cart\n';
const CLOSED = 'User-agent: *\nDisallow: /\n';

let w: LooksWorld;
let robots: string;
const asked: string[] = [];
const sent: { name: string; data: { siteId: string; deployRef: string | null; at: string } }[] = [];

beforeAll(async () => {
  w = await looksWorld();
  h.db = w.db;
}, 300_000);
afterAll(async () => w.db.close());
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: T0 });
  for (const flag of [
    'V2_CHECKS_PUBLIC',
    'V2_PIPELINE',
    'V2_MONITORING_ENGINE',
    'V2_WEBHOOKS_AND_DEPLOY_HOOKS',
  ]) {
    vi.stubEnv(flag, '1');
  }
  vi.stubEnv('CRAWL_PAUSED', '');
  vi.spyOn(inngest, 'send').mockImplementation(async (e) => {
    sent.push(e as never);
    return { ids: [] };
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const fetch = (async (url: string) => {
  asked.push(url);
  return { status: 200, body: robots };
}) as unknown as typeof safeFetch;

describe('a deploy of a lab site, end to end', () => {
  it('creates the hook, takes the deploy, looks two minutes later and stores what changed', async () => {
    // The hourly read before the deploy, which the look compares with.
    robots = OPEN;
    await robotsWork({ ...robotsDeps(process.env, w.sb as never), fetch }).robotsRead(
      w.siteId,
      '2026-12-30T10:00:00.000Z',
    );

    h.userId = w.userId;
    const settings = `${ORIGIN}/api/sites/${w.siteId}/deploy-hook`;
    const ctx = { params: Promise.resolve({ id: w.siteId }) };
    const json = { origin: ORIGIN, 'content-type': 'application/json' };
    const made = await create(
      new Request(settings, { method: 'POST', headers: json, body: '{"label":"Shop"}' }),
      ctx,
    );
    const { address, hook } = (await made.json()) as { address: string; hook: { host: string } };
    expect([made.status, hook.host]).toEqual([201, HOST]);

    // The deploy pipeline has the address and no session.
    h.userId = null;
    robots = CLOSED;
    asked.length = 0;
    const post = () =>
      deploy(
        new Request(address, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{"deploy_ref":"dpl_lab"}',
        }),
        { params: Promise.resolve({ hook: address.split('/').at(-1)! }) },
      );
    const res = await post();
    expect([res.status, await res.json()]).toEqual([202, { lookAt: '2026-12-30T10:42:00.000Z' }]);
    expect(asked).toEqual([]);
    expect(sent.map((e) => e.name)).toEqual(['look.deploy.requested']);

    const fn = createDeployLookFn({
      deployLook: (siteId, ref, at) =>
        makeDeployLook({ ...deployLookDeps(process.env, w.sb as never), fetch }, siteId, ref, at),
    }) as unknown as { fn(ctx: unknown): Promise<unknown> };
    await fn.fn({
      event: sent[0],
      step: {
        sleepUntil: async (_id: string, at: string) => void vi.setSystemTime(Date.parse(at)),
        run: async (_id: string, body: () => Promise<unknown>) => body(),
      },
    });

    expect(asked).toEqual([`https://${HOST}/robots.txt`]);
    const looks = await w.looks('deploy_look');
    expect(looks).toMatchObject([{ deploy_ref: 'dpl_lab', outcome: 'changed', reason: null }]);
    expect(looks[0]!.started_at).toEqual(new Date('2026-12-30T10:42:00.000Z'));
    expect(await w.changes()).toMatchObject([
      { source: 'deploy_look', look_id: looks[0]!.id, check_id: null, after: ['Disallow: /'] },
    ]);
    expect(await w.rows(`select 1 from public.checks`)).toEqual([]);

    // Deleted, the same address opens nothing.
    h.userId = w.userId;
    expect(
      (await DELETE(new Request(settings, { method: 'DELETE', headers: json }), ctx)).status,
    ).toBe(200);
    expect((await post()).status).toBe(404);
    expect(sent).toHaveLength(1);
  });
});
