import { randomUUID } from 'node:crypto';
import type { PGlite } from '@electric-sql/pglite';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyAllMigrations, freshDb } from '../../../__tests__/helpers/pglite-migrations';
import { postgrestOver } from '../../../__tests__/helpers/postgrest-pglite';
import {
  ROWS,
  insertRow,
  personalAccount,
  prepareMeasurement,
  signUp,
} from '../../../__tests__/helpers/v2-check-tables';
import { fixture } from '../fixtures';
import { integrationsView } from '../view/integrations';
import { slackFailure } from '../account/slack-failure';
import type { SlackResult } from './slack';

/**
 * Where a webhook URL could leak once an alert has been posted to it (note 027, item 2). A planted URL
 * goes through alertFn's own dependencies (`alertDeps`, functions.ts) over the migrated schema, with
 * Slack answering each way it can: then every row of `alert_events` and `slack_sends`, every line
 * logged, every payload handed to PostHog's capture, every answer and error, the failure read and
 * the Integrations card built from it are searched for the URL's secret path.
 */

const captures: unknown[] = [];
vi.mock('../../analytics-server', () => ({
  captureServerEvent: async (...args: unknown[]) => {
    captures.push(args);
  },
}));

const { alertDeps } = await import('./functions');
const { deliverAlert, planAlert } = await import('./alerts');
const { supabaseAlertStore } = await import('./alerts-store');

const CANARY_PATH = 'T0PLANTED/B0PLANTED/xLeakCanary9876';
const URL = `https://hooks.slack.com/services/${CANARY_PATH}`;
const PEPPER = 'q'.repeat(40);
const ENV = {
  NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:1',
  SUPABASE_SERVICE_ROLE_KEY: 'not-used',
  TRIAL_LEDGER_PEPPER: PEPPER,
};

let db: PGlite;
beforeAll(async () => {
  db = await freshDb();
  await applyAllMigrations(db);
  await prepareMeasurement(db);
}, 300_000);
afterAll(async () => db.close());

const logged: unknown[] = [];
beforeEach(() => {
  captures.length = 0;
  logged.length = 0;
  for (const m of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, m).mockImplementation((...a: unknown[]) => void logged.push(a));
  }
});
afterEach(() => vi.restoreAllMocks());

/** A paid account with Slack connected to the planted URL, a rule that fires on it, and a check. */
async function world() {
  const userId = await signUp(db, `leak-${randomUUID()}@example.com`);
  const { accountId } = await personalAccount(db, userId);
  await db.query(
    `update public.accounts
        set state = 'pro_trial', tier = 'pro', trial_variant = 'no_card',
            trial_ends_at = now() + interval '7 days', trial_used_at = now(),
            state_history = state_history || jsonb_build_array(
              jsonb_build_object('state', 'pro_trial', 'since', now()))
      where id = $1`,
    [accountId],
  );
  await db.query(`select public.set_account_slack_webhook($1, $2)`, [accountId, URL]);
  const siteId = randomUUID();
  await insertRow(db, 'sites', ROWS.sites(siteId, accountId, `${siteId.slice(0, 8)}.example`));
  await insertRow(db, 'alert_rules', {
    ...ROWS.alert_rules(randomUUID(), accountId, null, 'any_change'),
    channels: ['slack'],
  });
  const previous = randomUUID();
  await insertRow(db, 'checks', ROWS.checks(previous, siteId));
  const checkId = randomUUID();
  await insertRow(db, 'checks', { ...ROWS.checks(checkId, siteId), previous_check_id: previous });
  await insertRow(db, 'changes', ROWS.changes(randomUUID(), siteId, checkId));
  return { accountId, checkId };
}

function deps(answer: SlackResult) {
  const d = alertDeps(ENV);
  const posted: string[] = [];
  return {
    posted,
    deps: {
      ...d,
      store: supabaseAlertStore(postgrestOver(db, { maxRows: 1000 })),
      postSlack: async (url: string) => {
        posted.push(url);
        return answer;
      },
    },
  };
}

/** Every row of `table`, and how many of them are this check's: the sweep reads all of them. */
const rows = async (table: string, checkId: string) => {
  const all = (await db.query<{ r: unknown }>(`select to_jsonb(t) as r from public.${table} t`))
    .rows;
  return { all, own: all.filter((x) => JSON.stringify(x.r).includes(checkId)).length };
};

describe('a planted webhook URL is found nowhere after an alert (note 027)', () => {
  it.each([
    ['sent', { ok: true }],
    ['refused for good', { ok: false, code: 'slack_404', retryable: false }],
    ['refused, to be retried', { ok: false, code: 'slack_503', retryable: true }],
  ] as const)('Slack %s', async (_, answer) => {
    const w = await world();
    const { deps: dd, posted } = deps(answer);
    const plan = await planAlert(dd, w.checkId);
    const out = await deliverAlert(dd, w.checkId, 'slack').catch((e: unknown) => ({
      error: String(e),
      stack: (e as Error).stack,
    }));
    const failure = await slackFailure(
      postgrestOver(db, { maxRows: 1000 }),
      w.accountId,
      PEPPER,
      new Date(),
    );
    const bad = fixture('bad-site');
    const card = integrationsView(
      bad,
      { accountId: 'a0000000-0000-4000-8000-000000000001', now: bad.as_of },
      'e987',
      'owner',
      undefined,
      failure,
    );

    // Not vacuous: the URL reached the poster, and each place searched holds something.
    expect(posted).toEqual([URL]);
    const events = await rows('alert_events', w.checkId);
    const sends = await rows('slack_sends', w.checkId);
    // This check's own rows, so a case does not lean on the rows an earlier case left.
    expect([events.own, sends.own]).toEqual([1, 1]);
    // What each answer leaves: an event counted, a code logged, or an error for the retry.
    expect(
      answer.ok
        ? captures.length
        : answer.retryable
          ? String((out as { error?: string }).error)
          : logged.length,
    ).toBeTruthy();
    expect(failure === null).toBe(answer.ok);

    const haystack = JSON.stringify([
      events.all,
      sends.all,
      captures,
      logged,
      plan,
      out,
      failure,
      card,
    ]);
    expect(haystack).not.toContain(CANARY_PATH);
    expect(haystack).not.toContain('xLeakCanary9876');
    // The card's input placeholder names Slack's host and path prefix; only the secret part is a leak.
  });
});
