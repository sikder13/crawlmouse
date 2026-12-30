import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import {
  supabaseWebhookVault,
  WebhookVaultRefused,
  WebhookVaultUnavailable,
  type SaveDestination,
} from './webhook-vault';
import { webhookDeps } from './webhook-wiring';

// The adapter over the three Vault functions (issue #659), with a service-role client that keeps each
// call and gives a set answer.

const ACCOUNT = randomUUID();
const SITE = randomUUID();
const ID = randomUUID();
const URL_VALUE = 'https://receiver.lab.crawlmouse.com/in/path-value';
const SECRET = `cmwh_${'s'.repeat(43)}`;

type Answer = { data: unknown; error: { code?: string; message?: string } | null };

function client(answer: Answer) {
  const calls: [string, unknown][] = [];
  const rpc = async (fn: string, args: unknown) => {
    calls.push([fn, args]);
    return answer;
  };
  return { calls, sb: { rpc } as unknown as SupabaseClient };
}

const SAVE: SaveDestination = {
  accountId: ACCOUNT,
  siteId: SITE,
  destinationId: null,
  label: 'Ops',
  url: URL_VALUE,
  signingSecret: SECRET,
  enabled: false,
  minLevel: 'urgent',
  includeRecovery: false,
};
const SAVED = {
  id: ID,
  site_id: SITE,
  label: 'Ops',
  url_host: 'receiver.lab.crawlmouse.com',
  url_last4: 'alue',
  enabled: false,
  min_level: 'urgent',
  include_recovery: false,
  created: true,
  signing_changed: true,
};
const ROW = {
  destination_id: ID,
  account_id: ACCOUNT,
  site_id: null,
  label: 'Ops',
  webhook_url: URL_VALUE,
  signing_secret: SECRET,
  min_level: 'urgent',
  include_recovery: true,
};

const save = (data: unknown, over: Partial<SaveDestination> = {}) =>
  supabaseWebhookVault(client({ data, error: null }).sb).save({ ...SAVE, ...over });
const read = (data: unknown) =>
  supabaseWebhookVault(client({ data, error: null }).sb).read(ACCOUNT, ID);

describe('what is called', () => {
  it('save: the function, its nine named parameters, and the destination it answers', async () => {
    const { calls, sb } = client({ data: SAVED, error: null });
    expect(await supabaseWebhookVault(sb).save(SAVE)).toEqual(SAVED);
    expect(calls).toEqual([
      [
        'save_webhook_destination',
        {
          p_account: ACCOUNT,
          p_site: SITE,
          p_label: 'Ops',
          p_url: URL_VALUE,
          p_signing_secret: SECRET,
          p_enabled: false,
          p_min_level: 'urgent',
          p_include_recovery: false,
          p_destination: null,
        },
      ],
    ]);
  });

  it('save: what is kept goes as null, for a named account-wide destination', async () => {
    const data = { ...SAVED, site_id: null, created: false, signing_changed: false };
    const { calls, sb } = client({ data, error: null });
    await supabaseWebhookVault(sb).save({
      accountId: ACCOUNT,
      siteId: null,
      destinationId: ID,
      label: 'Ops',
      url: null,
      signingSecret: null,
      enabled: null,
      minLevel: null,
      includeRecovery: null,
    });
    expect(calls[0]![1]).toEqual({
      p_account: ACCOUNT,
      p_site: null,
      p_label: 'Ops',
      p_url: null,
      p_signing_secret: null,
      p_enabled: null,
      p_min_level: null,
      p_include_recovery: null,
      p_destination: ID,
    });
  });

  it('rotate: the account, the destination and the new secret', async () => {
    const { calls, sb } = client({ data: { id: ID, rotated: true }, error: null });
    await supabaseWebhookVault(sb).rotate(ACCOUNT, ID, SECRET);
    expect(calls).toEqual([
      [
        'rotate_webhook_signing_secret',
        { p_account: ACCOUNT, p_destination: ID, p_new_signing_secret: SECRET },
      ],
    ]);
  });

  it('read: the exact destination with no site, mapped to its URL and secret', async () => {
    const { calls, sb } = client({ data: [ROW], error: null });
    expect(await supabaseWebhookVault(sb).read(ACCOUNT, ID)).toEqual({
      url: URL_VALUE,
      signingSecret: SECRET,
    });
    expect(calls).toEqual([
      [
        'read_webhook_destination_for_sending',
        { p_account: ACCOUNT, p_site: null, p_destination: ID },
      ],
    ]);
  });

  it('the sender and the settings route run on it', async () => {
    const { calls, sb } = client({ data: [ROW], error: null });
    await webhookDeps({}, sb).vault.read(ACCOUNT, ID);
    expect(calls.map(([fn]) => fn)).toEqual(['read_webhook_destination_for_sending']);
  });
});

describe('what is not taken', () => {
  it('no row is nothing to send to', async () => {
    expect(await read([])).toBeNull();
  });

  it.each([
    ['another account’s row', () => read([{ ...ROW, account_id: randomUUID() }])],
    ['another destination’s row', () => read([{ ...ROW, destination_id: randomUUID() }])],
    ['two rows', () => read([ROW, ROW])],
    ['a row with no secret', () => read([{ ...ROW, signing_secret: null }])],
    ['no rows array', () => read(null)],
    ['a save answered for another site', () => save({ ...SAVED, site_id: randomUUID() })],
    ['a save answered for another destination', () => save(SAVED, { destinationId: randomUUID() })],
    ['a save with no answer', () => save(null)],
  ])('%s is storage that is not available', async (_, run) => {
    const error = await run().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(WebhookVaultUnavailable);
    expect(String(error)).not.toMatch(/path-value|cmwh_/);
  });
});

describe('errors', () => {
  const calling = (code: string | undefined) => {
    const message = `Failing row contains (${URL_VALUE}, ${SECRET})`;
    const vault = supabaseWebhookVault(client({ data: null, error: { code, message } }).sb);
    return {
      save: () => vault.save(SAVE),
      rotate: () => vault.rotate(ACCOUNT, ID, SECRET),
      read: () => vault.read(ACCOUNT, ID),
    };
  };
  const caught = async (run: () => Promise<unknown>) => {
    const error = await run().then(
      () => null,
      (e: unknown) => e,
    );
    expect(String(error)).not.toMatch(/path-value|cmwh_|Failing row/);
    return error;
  };

  it.each([
    ['P0002', 'not_found'],
    ['22023', 'invalid'],
    ['23514', 'upgrade_required'],
  ])('%s on a save or a rotation is %s', async (code, why) => {
    for (const run of [calling(code).save, calling(code).rotate]) {
      const error = await caught(run);
      expect(error).toBeInstanceOf(WebhookVaultRefused);
      expect((error as WebhookVaultRefused).why).toBe(why);
    }
  });

  it.each(['PGRST202', '42883', 'XX000', '42501', '', undefined])(
    '%s is storage that is not available, on every call',
    async (code) => {
      for (const run of Object.values(calling(code))) {
        expect(await caught(run)).toBeInstanceOf(WebhookVaultUnavailable);
      }
    },
  );
});
