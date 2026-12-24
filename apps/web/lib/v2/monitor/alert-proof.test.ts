/**
 * Issue #528, from a change on a site to the alert's two requests. A site is served on this machine
 * and checked three times through the real pipeline and crawl worker (test-support/monitored-site.ts):
 * a first check, one with nothing changed, and one after a link was removed. Each check's own
 * `check.finished` event is then given to the alert function as production wires it
 * (`monitorFunctions`), over the migrated schema.
 *
 * What stands in: `createClient` answers a PostgREST stand-in over that database; `fetch` to
 * api.resend.com and hooks.slack.com is sent to a receiver on this machine, and to any other host it
 * throws; the lookup of Slack's host answers a fixed public address; the PostHog capture is recorded.
 *
 * So `sent` here means the provider's stand-in accepted the request. Nothing here shows that Resend
 * put a message in an inbox or that Slack showed one in a channel.
 */
import { randomUUID } from 'node:crypto';
import { promises as dns } from 'node:dns';
import type { PGlite } from '@electric-sql/pglite';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ALERT_FN_ID } from '../../../../../inngest/alerts';
import type { CheckFinished } from '../../../../../inngest/check-events';
import {
  startServer,
  type FixtureServer,
} from '../../../../../packages/worker/src/test-support/http';
import { applyAllMigrations, freshDb } from '../../../__tests__/helpers/pglite-migrations';
import { postgrestOver } from '../../../__tests__/helpers/postgrest-pglite';
import {
  ROWS,
  insertRow,
  personalAccount,
  signUp,
} from '../../../__tests__/helpers/v2-check-tables';
import { supabaseAlertRulePorts } from '../account/alert-rules';
import { seedDefaultAlertRules } from './alert-defaults';
import { monitorFunctions } from './functions';
import { SITE_HOST, UNLINKED, startMonitoredSite } from './test-support/monitored-site';

const held = vi.hoisted(() => ({ db: null as unknown, captures: [] as unknown[] }));
vi.mock('@supabase/supabase-js', async (original) => ({
  ...(await original<object>()),
  createClient: () => postgrestOver(held.db as PGlite, { maxRows: 1000 }),
}));
vi.mock('../../analytics-server', () => ({
  captureServerEvent: async (_cookie: unknown, e: unknown) => void held.captures.push(e),
}));

const ENV = {
  NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:1',
  SUPABASE_SERVICE_ROLE_KEY: 'not-a-key',
  RESEND_API_KEY: 'local-receiver-only',
  TRIAL_LEDGER_PEPPER: 'p'.repeat(40),
  EMAIL_LINK_SECRET: 's'.repeat(40),
};
const HOOK_PATH = '/services/T0LOCAL/B0LOCAL/proofOnly';
const HOOK = `https://hooks.slack.com${HOOK_PATH}`;
const EMAIL = 'owner@alert-proof.test';

let db: PGlite;
let accountId: string;
let siteId: string;
let first: CheckFinished;
let quiet: CheckFinished;
let changed: CheckFinished;
/** The paths the local site was asked for during the last check. */
let requested: string[];

interface Received {
  path: string;
  headers: Record<string, unknown>;
  body: Record<string, unknown>;
}
let receiver: FixtureServer;
const received: Received[] = [];
/** What the receiver answers each provider with; 200 unless a test says otherwise. */
const answers = { resend: 200, slack: 200 };

const client = () => postgrestOver(db, { maxRows: 1000 });
const realFetch = globalThis.fetch;

beforeAll(async () => {
  db = await freshDb();
  held.db = db;
  await applyAllMigrations(db);
  ({ accountId } = await personalAccount(db, await signUp(db, EMAIL)));
  await db.query(
    `update public.accounts
        set state = 'pro_trial', tier = 'pro', trial_variant = 'no_card',
            trial_ends_at = now() + interval '7 days', trial_used_at = now(),
            state_history = state_history || jsonb_build_array(
              jsonb_build_object('state', 'pro_trial', 'since', now()))
      where id = $1`,
    [accountId],
  );
  siteId = randomUUID();
  await insertRow(db, 'sites', ROWS.sites(siteId, accountId, SITE_HOST));

  const site = await startMonitoredSite(db, siteId);
  try {
    first = await site.check('manual');
    quiet = await site.check('scheduled');
    site.unlink();
    const before = site.requested().length;
    changed = await site.check('scheduled');
    requested = site.requested().slice(before);
  } finally {
    await site.stop();
  }

  receiver = await startServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const resend = req.url === '/emails';
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
      received.push({ path: req.url ?? '', headers: req.headers, body });
      res.statusCode = resend ? answers.resend : answers.slack;
      res.setHeader('content-type', resend ? 'application/json' : 'text/plain');
      const ok = res.statusCode === 200;
      res.end(resend ? JSON.stringify(ok ? { id: 'local-message-1' } : { name: 'refused' }) : 'ok');
    });
  });
}, 300_000);

afterAll(async () => {
  await receiver?.close();
  await db?.close();
});

beforeEach(async () => {
  received.length = 0;
  held.captures.length = 0;
  Object.assign(answers, { resend: 200, slack: 200 });
  // Each test sends the same check's alert, so none finds what another recorded.
  await db.exec(`
    delete from public.alert_events; delete from public.email_sends; delete from public.slack_sends;
    update public.changes set notified = null;`);
  await supabaseAlertRulePorts(client()).clearSlack(accountId);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.spyOn(dns, 'lookup').mockResolvedValue([{ address: '93.184.215.14', family: 4 }] as never);
  vi.stubGlobal('fetch', (async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.origin !== 'https://api.resend.com' && url.origin !== 'https://hooks.slack.com')
      throw new Error(`alert-proof: a request to ${url.origin}`);
    return realFetch(`${receiver.base}${url.pathname}`, init);
  }) as typeof fetch);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Slack connected the way the account's Slack form saves it, once the page has seeded the rules. */
async function connectSlack() {
  await seedDefaultAlertRules(client(), accountId);
  await supabaseAlertRulePorts(client()).setSlack(accountId, HOOK);
}

/** The production alert function on one check's event, each step run once, as it is reached. */
async function alertOn(event: CheckFinished, env: Record<string, string | undefined> = ENV) {
  const fn = monitorFunctions(env).find(
    (f) => (f as unknown as { opts: { id: string } }).opts.id === ALERT_FN_ID,
  ) as unknown as { fn(ctx: unknown): Promise<unknown> };
  return fn.fn({
    event: { data: event },
    step: { run: (_id: string, body: () => Promise<unknown>) => body(), sleep: async () => {} },
  });
}

async function rows<T>(sql: string, args: unknown[] = []): Promise<T[]> {
  return (await db.query<T>(sql, args)).rows;
}
interface ChangeRow {
  id: string;
  kind: string;
  subject: string;
  summary: string;
  previous_check_id: string;
  fix_id: string;
  notified: { channels: string[] } | null;
}
const changesOf = (checkId: string) =>
  rows<ChangeRow>(`select * from public.changes where check_id = $1 and kind <> 'baseline'`, [
    checkId,
  ]);
const orphanChange = async () =>
  (await changesOf(changed.checkId)).find((c) => c.subject === 'orphans' && c.kind === 'opened')!;
const events = () =>
  rows<{ channel: string; status: string; reason: string | null; change_ids: string[] }>(
    `select e.channel, e.status, e.reason, e.change_ids
       from public.alert_events e join public.alert_rules r on r.id = e.rule_id
      where e.check_id = $1 and r.kind = 'new_orphans' order by e.channel`,
    [changed.checkId],
  );

describe('a link removed from a site is recorded by monitoring (acceptance 1)', () => {
  it('requested the site’s pages over HTTP, the unlinked one among them', () => {
    expect(requested).toContain('/');
    expect(requested).toContain(UNLINKED);
  });

  it('opened no orphan while the link was there', async () => {
    for (const c of [first, quiet]) {
      expect((await changesOf(c.checkId)).filter((x) => x.subject === 'orphans')).toEqual([]);
    }
  });

  it('stores the page as an orphan and the change that says so, against the check before', async () => {
    const orphans = async (checkId: string) =>
      (
        await rows<{ url: string }>(
          `select url from public.page_results where check_id = $1 and is_orphan`,
          [checkId],
        )
      ).map((r) => r.url);
    expect(await orphans(quiet.checkId)).toEqual([]);
    expect(await orphans(changed.checkId)).toEqual([`https://${SITE_HOST}${UNLINKED}`]);
    expect(await orphanChange()).toMatchObject({ previous_check_id: quiet.checkId });
  });
});

describe('that change produces an alert (acceptance 2)', () => {
  it('alerts on the changed check, and not on the first check or the unchanged one', async () => {
    expect(await alertOn(first)).toEqual({ skip: 'first_check' });
    expect(await alertOn(quiet)).toEqual({ skip: 'nothing_fired' });
    expect(received).toEqual([]);
    expect(await alertOn(changed)).toMatchObject({ sent: { email: { status: 'sent' } } });
    expect(await events()).toEqual([
      { channel: 'email', status: 'sent', reason: null, change_ids: [(await orphanChange()).id] },
    ]);
  });
});

describe('the change email (acceptance 3)', () => {
  it('is handed to the mail provider once, for the owner, naming the change', async () => {
    await alertOn(changed);
    const change = await orphanChange();
    expect(received.map((r) => r.path)).toEqual(['/emails']);
    const [mail] = received;
    expect(mail!.body.to).toEqual([EMAIL]);
    expect(mail!.body.subject).toContain(SITE_HOST);
    expect(mail!.body.text).toContain(change.summary);
    expect(mail!.body.text).toContain(`/audit/${changed.checkId}/fix/${change.fix_id}`);
    expect(change.notified).toMatchObject({ channels: ['email'] });
    expect(
      await rows(`select status, provider_message_id, error_code from public.email_sends`),
    ).toEqual([{ status: 'sent', provider_message_id: 'local-message-1', error_code: null }]);
    // The same event again sends no second email.
    await alertOn(changed);
    expect(received).toHaveLength(1);
  });

  it('records the provider’s refusal, and does not mark the change notified', async () => {
    answers.resend = 403;
    expect(await alertOn(changed)).toMatchObject({
      sent: { email: { status: 'failed', reason: 'send_failed' } },
    });
    expect(await rows(`select status, error_code from public.email_sends`)).toEqual([
      { status: 'failed', error_code: 'provider_403' },
    ]);
    expect(await events()).toMatchObject([
      { channel: 'email', status: 'failed', reason: 'send_failed' },
    ]);
    expect((await orphanChange()).notified).toBeNull();
  });

  it('records why nothing was sent when the deployment has no mail key', async () => {
    await alertOn(changed, { ...ENV, RESEND_API_KEY: undefined });
    expect(received).toEqual([]);
    expect(await events()).toMatchObject([
      { channel: 'email', status: 'suppressed', reason: 'mail_unconfigured' },
    ]);
  });
});

describe('the Slack alert (acceptance 4)', () => {
  const slackPosts = () => received.filter((r) => r.path === HOOK_PATH);

  it('is posted once to the connected webhook, naming the change', async () => {
    await connectSlack();
    expect(await alertOn(changed)).toMatchObject({
      sent: { email: { status: 'sent' }, slack: { status: 'sent' } },
    });
    const change = await orphanChange();
    expect(slackPosts()).toHaveLength(1);
    expect(slackPosts()[0]!.body.text).toContain(SITE_HOST);
    expect(slackPosts()[0]!.body.text).toContain(change.summary);
    expect(slackPosts()[0]!.body.text).toContain(`/audit/${changed.checkId}`);
    expect(change.notified).toMatchObject({ channels: ['email', 'slack'] });
    expect(await rows(`select status, error_code from public.slack_sends`)).toEqual([
      { status: 'sent', error_code: null },
    ]);
    await alertOn(changed);
    expect(slackPosts()).toHaveLength(1);
  });

  it('records Slack’s refusal, and the email still goes', async () => {
    await connectSlack();
    answers.slack = 404;
    expect(await alertOn(changed)).toMatchObject({
      sent: { email: { status: 'sent' }, slack: { status: 'failed', reason: 'slack_404' } },
    });
    expect(await rows(`select status, error_code from public.slack_sends`)).toEqual([
      { status: 'failed', error_code: 'slack_404' },
    ]);
    expect(await events()).toMatchObject([
      { channel: 'email', status: 'sent' },
      { channel: 'slack', status: 'failed', reason: 'slack_404' },
    ]);
    expect((await orphanChange()).notified).toMatchObject({ channels: ['email'] });
  });

  it('is not posted while Slack is not connected', async () => {
    await alertOn(changed);
    expect(slackPosts()).toEqual([]);
    expect((await events()).map((e) => e.channel)).toEqual(['email']);
  });
});
