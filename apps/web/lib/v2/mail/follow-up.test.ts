import { describe, expect, it, vi } from 'vitest';
import { hashMailAddress } from './address-hash';
import { followUpHandlers } from './follow-up';
import type { FollowUpCheck, FollowUpStore } from './follow-up-store';
import { memoryLedger, memoryTransport, type MemoryTransport } from './memory';
import { MailRetry, type MailDeps } from './send';
import { verifyUnsubscribe } from './unsubscribe-token';

/** The day-2 follow-up's decision and send (issue #529): who gets it, what it says, and that it is one. */

const NOW = new Date('2026-12-20T12:00:00.000Z');
const SECRET = 'k'.repeat(40);
const PEPPER = 'p'.repeat(40);
const CHECK = '11111111-2222-4333-8444-555555555555';
const OTHER = '66666666-2222-4333-8444-555555555555';
const ADDRESS = 'dana.reader@example.com';
const HASH = hashMailAddress(PEPPER, ADDRESS);

const kept: FollowUpCheck = {
  status: 'finished',
  host: 'shop.example',
  accountId: 'a1111111-2222-4333-8444-555555555555',
  removed: false,
  marked: false,
};

function setup(
  o: {
    /** The check on day 2; null, as by default, once it was deleted. */
    check?: FollowUpCheck | null;
    waiting?: [string, string][];
    suppressed?: string[];
    mail?: Partial<MailDeps>;
    transport?: MemoryTransport;
    linkSecret?: string | null;
  } = {},
) {
  const waiting = new Map(o.waiting ?? [[CHECK, ADDRESS]]);
  const store: FollowUpStore = {
    enroll: async (id, email) => void waiting.set(id, email),
    address: async (id) => waiting.get(id) ?? null,
    remove: vi.fn(async (id: string) => void waiting.delete(id)),
    check: async () => o.check ?? null,
    purge: async () => 0,
  };
  const transport = o.transport ?? memoryTransport();
  const log = vi.fn();
  const mail: MailDeps = {
    ledger: memoryLedger(new Set(o.suppressed)),
    transport,
    pepper: PEPPER,
    now: () => NOW,
    log,
    ...o.mail,
  };
  const linkSecret = o.linkSecret === undefined ? SECRET : o.linkSecret;
  return { h: followUpHandlers({ mail, store, linkSecret }), store, waiting, transport, log };
}

describe('who gets the day-2 follow-up (issue #529)', () => {
  it.each<[string, FollowUpCheck | null]>([
    ['the audit was deleted, since nobody kept it', null],
    ['the audit is still there and nobody keeps it', { ...kept, accountId: null }],
    ['the audit was kept', kept],
    ['the audit was kept and is partial', { ...kept, status: 'partial' }],
  ])('sent when %s', async (_, check) => {
    const s = setup({ check });
    expect(await s.h.send(CHECK, 'shop.example')).toBe('sent');
    expect(s.transport.sent.map((m) => m.to)).toEqual([ADDRESS]);
    expect(s.waiting.size).toBe(0);
  });

  it.each<[string, string, Parameters<typeof setup>[0]]>([
    ['no address is waiting', 'stopped', { waiting: [] }],
    ['only another audit has an address waiting', 'stopped', { waiting: [[OTHER, ADDRESS]] }],
    ['the site was removed from its account', 'removed', { check: { ...kept, removed: true } }],
    ['the account is being deleted', 'marked', { check: { ...kept, marked: true } }],
    ['the kept audit failed', 'no_result', { check: { ...kept, status: 'failed' } }],
    ['the address is suppressed', 'suppressed', { suppressed: [HASH] }],
    ['no stop link can be made', 'unconfigured', { linkSecret: null }],
    ['there is no pepper', 'unconfigured', { mail: { pepper: null } }],
  ])('not sent when %s', async (_, outcome, o) => {
    const s = setup(o);
    expect(await s.h.send(CHECK, 'shop.example')).toBe(outcome);
    expect(s.transport.sent).toEqual([]);
    expect(s.waiting.has(CHECK)).toBe(false);
  });

  it('host answers the audited host, and null for a deleted check', async () => {
    expect(await setup({ check: kept }).h.host(CHECK)).toBe('shop.example');
    expect(await setup().h.host(CHECK)).toBeNull();
  });
});

describe('the follow-up is sent once', () => {
  it('a second run for the same check sends nothing', async () => {
    const s = setup();
    expect(await s.h.send(CHECK, 'shop.example')).toBe('sent');
    expect(await s.h.send(CHECK, 'shop.example')).toBe('stopped');
    expect(s.transport.sent).toHaveLength(1);
  });

  it('a step retried after the send, its address still there, finds it sent', async () => {
    const s = setup();
    vi.mocked(s.store.remove).mockRejectedValueOnce(new Error('down'));
    await expect(s.h.send(CHECK, 'shop.example')).rejects.toBeInstanceOf(MailRetry);
    expect(await s.h.send(CHECK, 'shop.example')).toBe('done');
    expect(s.transport.sent).toHaveLength(1);
    expect(s.waiting.size).toBe(0);
  });

  it('one address left on two audits gets one', async () => {
    const s = setup({
      waiting: [
        [CHECK, ADDRESS],
        [OTHER, ADDRESS],
      ],
    });
    expect(await s.h.send(CHECK, 'shop.example')).toBe('sent');
    expect(await s.h.send(OTHER, 'blog.example')).toBe('done');
    expect(s.transport.sent).toHaveLength(1);
    expect(s.waiting.size).toBe(0);
  });

  it('a send the transport asks to retry keeps the address for the retry', async () => {
    const s = setup({
      transport: memoryTransport({ ok: false, retryable: true, code: 'http_500' }),
    });
    await expect(s.h.send(CHECK, 'shop.example')).rejects.toBeInstanceOf(MailRetry);
    expect(s.waiting.get(CHECK)).toBe(ADDRESS);
  });
});

describe('what the follow-up says', () => {
  const sent = async (check: FollowUpCheck | null) => {
    const s = setup({ check });
    await s.h.send(CHECK, 'shop.example');
    return { mail: s.transport.sent[0]!, log: s.log };
  };

  it('links to a kept audit', async () => {
    const { mail } = await sent(kept);
    expect(mail.subject).toBe('Your audit of shop.example: what to fix first');
    for (const part of [mail.text, mail.html]) expect(part).toContain(`/audit/${CHECK}`);
  });

  it('says an audit nobody kept was deleted, and links to a new one, not to it', async () => {
    const { mail } = await sent(null);
    expect(mail.subject).toBe('Your audit of shop.example was deleted');
    expect(mail.text).toContain('Audit the site again: https://crawlmouse.com/');
    for (const part of [mail.text, mail.html]) expect(part).not.toContain(CHECK);
  });

  it.each([
    ['kept', kept],
    ['deleted', null],
  ])('%s: has a stop link and one-click headers, and names no address', async (_, check) => {
    const { mail, log } = await sent(check);
    const link = /https:\/\/crawlmouse\.com\/unsubscribe\?t=([\w.%-]+)/;
    const token = decodeURIComponent(link.exec(mail.text)![1]!);
    expect(verifyUnsubscribe(SECRET, token, NOW)).toEqual({
      ok: true,
      kind: 'address',
      addressHash: HASH,
    });
    expect(mail.html).toMatch(link);
    expect(mail.headers['List-Unsubscribe']).toMatch(
      /^<https:\/\/crawlmouse\.com\/api\/unsubscribe\?t=.+>$/,
    );
    expect(mail.headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
    const written = JSON.stringify([mail.subject, mail.text, mail.html, mail.headers]);
    expect(written).not.toContain('dana');
    expect(JSON.stringify(log.mock.calls)).not.toContain('dana');
  });
});
