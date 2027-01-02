// @vitest-environment jsdom
/**
 * S-13: the owner's share link controls on the Site page, click by click: the first read, the
 * expiry select, Revoke and Restore, a failed save, and Copy, Open and Update beside them.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SITE_COPY } from '../../../../lib/v2/copy/site';
import { action } from '../../../../lib/v2/view/account-actions';
import { LiveActions } from '../account/LiveActions';
import { PublicLinkControl } from './PublicLink';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const COPY = SITE_COPY.publicLink;
const CHECK = '70000000-0000-4000-8000-000000000001';
const URL_ = 'https://crawlmouse.com/r/a-link';
const PATH = '/api/reports/a-link/share-control';
const reload = vi.fn();
const writeText = vi.fn(async (_t: string) => undefined);

let root: Root;
let host: HTMLDivElement;

type Control = { expiresAt: string | null; revokedAt: string | null };
const OPEN: Control = { expiresAt: null, revokedAt: null };
const DAY = 24 * 60 * 60 * 1000;
const inDays = (d: number) => new Date(Date.now() + d * DAY).toISOString();

interface Call {
  url: string;
  method: string;
  body: unknown;
}

/**
 * A fake server holding one link's control. `hold` keeps the GET unanswered until released, and
 * `failPost` makes the next POST answer with that status (or reject, for a network failure).
 */
function server(initial: Control = OPEN, opts: { holdGet?: boolean; getStatus?: number } = {}) {
  let control = { ...initial };
  const calls: Call[] = [];
  let release: () => void = () => undefined;
  const gate = opts.holdGet ? new Promise<void>((done) => (release = done)) : Promise.resolve();
  let failPost: number | 'network' | null = null;
  const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ url, method, body });
    if (url === '/api/reports/mint') return new Response(JSON.stringify({ slug: 'a-link' }));
    if (method === 'GET') {
      await gate;
      if (opts.getStatus) return new Response('{}', { status: opts.getStatus });
      return new Response(JSON.stringify(control));
    }
    if (failPost) {
      const f = failPost;
      failPost = null;
      if (f === 'network') throw new Error('down');
      return new Response('{}', { status: f });
    }
    if (body?.copied) return new Response(JSON.stringify(control));
    if (body && 'expiresInDays' in body)
      control = {
        ...control,
        expiresAt: body.expiresInDays === null ? null : inDays(body.expiresInDays),
      };
    if (body && 'revoked' in body)
      control = { ...control, revokedAt: body.revoked ? new Date().toISOString() : null };
    return new Response(JSON.stringify(control));
  });
  return {
    fetcher,
    calls,
    posts: () => calls.filter((c) => c.method === 'POST'),
    release: () => release(),
    failNext: (f: number | 'network') => (failPost = f),
    current: () => control,
  };
}

const select = () => host.querySelector('select')!;
const shown = () => select().selectedOptions[0]?.textContent ?? '';
const button = (name: string) =>
  [...host.querySelectorAll('button')].find((b) => b.textContent === name) ?? null;
const statuses = () => [...host.querySelectorAll('[role="status"]')].map((s) => s.textContent);

async function settle() {
  await act(async () => {
    await new Promise((done) => setTimeout(done, 0));
  });
}

async function draw(
  url: string | null = URL_,
  mintCheckId: string | null = CHECK,
  timeZone = 'America/Indiana/Indianapolis',
) {
  const control = (
    <PublicLinkControl
      link={{ url, mintCheckId }}
      open={url ? action('publicReport', 'Open', { slug: 'a-link' }) : null}
      timeZone={timeZone}
    />
  );
  await act(async () => root.render(<LiveActions>{control}</LiveActions>));
  await settle();
}

async function click(name: string) {
  await act(async () => {
    button(name)!.click();
  });
  await settle();
}

async function pick(value: string) {
  await act(async () => {
    const s = select();
    s.value = value;
    s.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await settle();
}

beforeEach(() => {
  reload.mockClear();
  writeText.mockClear();
  vi.stubGlobal('location', { ...window.location, reload });
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe('the first read of the link settings', () => {
  it('locks the select and Revoke until the settings are read, then shows them', async () => {
    const s = server({ expiresAt: inDays(7), revokedAt: null }, { holdGet: true });
    vi.stubGlobal('fetch', s.fetcher);
    await draw();
    expect(s.calls[0]).toMatchObject({ url: PATH, method: 'GET' });
    expect(select().disabled).toBe(true);
    expect(button('Revoke link')!.disabled).toBe(true);
    expect(shown()).toBe('Loading…');
    // It may prove revoked, so it is not offered yet.
    expect(button(COPY.copy)).toBeNull();
    await click('Revoke link');
    expect(s.posts()).toHaveLength(0);
    await act(async () => s.release());
    await settle();
    expect(select().disabled).toBe(false);
    expect(button('Revoke link')!.disabled).toBe(false);
    expect(shown()).toMatch(/^on /);
  });

  it('a link with no expiry reads never', async () => {
    vi.stubGlobal('fetch', server().fetcher);
    await draw();
    expect(shown()).toBe('never');
  });

  it('an expiry already past reads expired on <date>', async () => {
    vi.stubGlobal('fetch', server({ expiresAt: inDays(-2), revokedAt: null }).fetcher);
    await draw();
    expect(shown()).toMatch(/^expired on /);
  });

  it('a link already revoked loads as revoked: Restore, and the select disabled', async () => {
    vi.stubGlobal('fetch', server({ expiresAt: null, revokedAt: inDays(-1) }).fetcher);
    await draw();
    expect(button('Restore link')).not.toBeNull();
    expect(button('Revoke link')).toBeNull();
    expect(select().disabled).toBe(true);
    expect(statuses()).toContain('This link is revoked, so it does not open.');
    expect(statuses()).not.toContain('Link revoked');
  });

  it('an active link that loads says nothing in its status', async () => {
    vi.stubGlobal('fetch', server().fetcher);
    await draw();
    expect(statuses()).not.toContain('Link revoked');
  });

  it('a failed read says so and leaves nothing changeable', async () => {
    vi.stubGlobal('fetch', server(OPEN, { getStatus: 503 }).fetcher);
    await draw();
    expect(statuses()).toContain("This link's settings could not be read. Reload the page.");
    expect(select().disabled).toBe(true);
    expect(button('Revoke link')!.disabled).toBe(true);
    expect(button(COPY.copy)).not.toBeNull();
  });

  it('no link, no controls and no read', async () => {
    const s = server();
    vi.stubGlobal('fetch', s.fetcher);
    await draw(null);
    expect(host.querySelector('select')).toBeNull();
    expect(s.calls).toHaveLength(0);
  });
});

describe('the expiry in the account’s time zone (issue #770)', () => {
  // One instant, on 30 June in Indiana and 1 July in Tokyo. The browser has one zone, so at least
  // one of the two accounts is in another.
  it.each([
    ['America/Indiana/Indianapolis', '2099-07-01T02:02:00Z', 'on 30 Jun 2099, 22:02 EDT'],
    ['Asia/Tokyo', '2099-07-01T02:02:00Z', 'on 1 Jul 2099, 11:02 GMT+9'],
    // Each side of a clock change, in one account's zone.
    ['America/Indiana/Indianapolis', '2099-07-01T10:02:00Z', 'on 1 Jul 2099, 06:02 EDT'],
    ['America/Indiana/Indianapolis', '2099-01-01T11:02:00Z', 'on 1 Jan 2099, 06:02 EST'],
    ['America/Indiana/Indianapolis', '2026-10-30T10:02:00Z', 'expired on 30 Oct 2026, 06:02 EDT'],
  ])('an account in %s reads %s as "%s"', async (zone, expiresAt, words) => {
    vi.stubGlobal('fetch', server({ expiresAt, revokedAt: null }).fetcher);
    await draw(URL_, CHECK, zone);
    expect(shown()).toBe(words);
  });
});

describe('the Public link expires select', () => {
  it('is labelled "Public link expires", in sight and to a screen reader', async () => {
    vi.stubGlobal('fetch', server().fetcher);
    await draw();
    expect(select().getAttribute('aria-label')).toBe('Public link expires');
    expect(select().closest('label')!.firstChild!.textContent).toBe('Public link expires');
  });

  it.each([
    ['1', 1],
    ['7', 7],
    ['30', 30],
    ['90', 90],
  ])('picking in %s day(s) posts expiresInDays %s and then shows the saved date', async (v, n) => {
    const s = server();
    vi.stubGlobal('fetch', s.fetcher);
    await draw();
    await pick(v);
    expect(s.posts()).toEqual([{ url: PATH, method: 'POST', body: { expiresInDays: n } }]);
    expect(select().value).toBe('');
    expect(shown()).toMatch(/^on /);
    expect(statuses()).toContain('Saved');
  });

  it('picking never posts expiresInDays null and shows never', async () => {
    const s = server({ expiresAt: inDays(7), revokedAt: null });
    vi.stubGlobal('fetch', s.fetcher);
    await draw();
    await pick('never');
    expect(s.posts()[0]!.body).toEqual({ expiresInDays: null });
    expect(shown()).toBe('never');
  });

  it('a second change after the first shows the second saved date, not the old choice', async () => {
    const s = server();
    vi.stubGlobal('fetch', s.fetcher);
    await draw();
    await pick('7');
    const first = shown();
    await pick('30');
    expect(s.posts().map((p) => p.body)).toEqual([{ expiresInDays: 7 }, { expiresInDays: 30 }]);
    expect(shown()).toMatch(/^on /);
    expect(shown()).not.toBe(first);
  });

  it('while a save is in flight the select and Revoke are disabled and a second change posts nothing', async () => {
    let finish: (r: Response) => void = () => undefined;
    const posts: unknown[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        if ((init?.method ?? 'GET') === 'GET') return new Response(JSON.stringify(OPEN));
        posts.push(JSON.parse(String(init!.body)));
        return new Promise<Response>((done) => (finish = done));
      }),
    );
    await draw();
    await pick('7');
    expect(select().disabled).toBe(true);
    expect(button('Revoke link')!.disabled).toBe(true);
    await click('Revoke link');
    expect(posts).toHaveLength(1);
    await act(async () =>
      finish(new Response(JSON.stringify({ expiresAt: inDays(7), revokedAt: null }))),
    );
    await settle();
    expect(select().disabled).toBe(false);
  });
});

describe('Revoke and Restore', () => {
  it('Revoke asks inline first: Confirm revoke and Cancel, and posts nothing yet', async () => {
    const s = server({ expiresAt: inDays(7), revokedAt: null });
    vi.stubGlobal('fetch', s.fetcher);
    await draw();
    await click('Revoke link');
    expect(s.posts()).toEqual([]);
    expect(button('Revoke link')).toBeNull();
    expect(button('Confirm revoke')).not.toBeNull();
    expect(button('Cancel')).not.toBeNull();
    await click('Cancel');
    expect(s.posts()).toEqual([]);
    expect(button('Revoke link')).not.toBeNull();
    expect(button('Confirm revoke')).toBeNull();
    expect(s.current().revokedAt).toBeNull();
  });

  it('Confirm revoke posts revoked true, swaps to Restore, disables the select and says Link revoked', async () => {
    const s = server({ expiresAt: inDays(7), revokedAt: null });
    vi.stubGlobal('fetch', s.fetcher);
    await draw();
    await click('Revoke link');
    await click('Confirm revoke');
    expect(s.posts()).toEqual([{ url: PATH, method: 'POST', body: { revoked: true } }]);
    expect(button('Restore link')).not.toBeNull();
    expect(button('Revoke link')).toBeNull();
    expect(select().disabled).toBe(true);
    expect(shown()).toMatch(/^on /);
    expect(statuses()).toContain('Link revoked');
  });

  it('a revoked link offers no Copy and no Open, and a restored one offers both again', async () => {
    const s = server();
    vi.stubGlobal('fetch', s.fetcher);
    await draw();
    const offered = () => [button(COPY.copy) !== null, host.textContent!.includes('Open')];
    expect(offered()).toEqual([true, true]);
    await click('Revoke link');
    await click('Confirm revoke');
    expect(offered()).toEqual([false, false]);
    await click('Restore link');
    expect(offered()).toEqual([true, true]);
  });

  it('a link that loads revoked offers neither', async () => {
    vi.stubGlobal('fetch', server({ ...OPEN, revokedAt: inDays(-1) }).fetcher);
    await draw();
    expect(button('Restore link')).not.toBeNull();
    expect([button(COPY.copy), host.textContent!.includes('Open')]).toEqual([null, false]);
  });

  it('Restore posts revoked false, swaps back to Revoke, enables the select and says Link restored', async () => {
    const s = server({ expiresAt: inDays(7), revokedAt: inDays(-1) });
    vi.stubGlobal('fetch', s.fetcher);
    await draw();
    await click('Restore link');
    expect(s.posts()).toEqual([{ url: PATH, method: 'POST', body: { revoked: false } }]);
    expect(button('Revoke link')).not.toBeNull();
    expect(select().disabled).toBe(false);
    expect(shown()).toMatch(/^on /);
    expect(statuses()).toContain('Link restored');
  });

  it('Restore on a link whose expiry has passed does not say Link restored, and says how to reopen it', async () => {
    const s = server({ expiresAt: inDays(-2), revokedAt: inDays(-1) });
    vi.stubGlobal('fetch', s.fetcher);
    await draw();
    await click('Restore link');
    expect(s.posts()).toEqual([{ url: PATH, method: 'POST', body: { revoked: false } }]);
    expect(statuses()).not.toContain('Link restored');
    expect(statuses()).toContain(
      'Revocation cleared, but the link has expired. Set a new expiry to reopen it.',
    );
    expect(select().disabled).toBe(false);
    expect(shown()).toMatch(/^expired on /);
  });

  it.each([
    ['a refusal', 500 as const],
    ['a network failure', 'network' as const],
  ])('%s on Revoke keeps the link active, re-enables and says so', async (_n, f) => {
    const s = server();
    vi.stubGlobal('fetch', s.fetcher);
    await draw();
    s.failNext(f);
    await click('Revoke link');
    await click('Confirm revoke');
    expect(button('Revoke link')).not.toBeNull();
    expect(button('Revoke link')!.disabled).toBe(false);
    expect(select().disabled).toBe(false);
    expect(statuses()).toContain('That did not save. Try again.');
    // And a retry works.
    await click('Revoke link');
    await click('Confirm revoke');
    expect(button('Restore link')).not.toBeNull();
    expect(statuses()).toContain('Link revoked');
  });

  it('a failed expiry save keeps the saved date shown and re-enables the select', async () => {
    const s = server({ expiresAt: inDays(7), revokedAt: null });
    vi.stubGlobal('fetch', s.fetcher);
    await draw();
    const before = shown();
    s.failNext(500);
    await pick('30');
    expect(shown()).toBe(before);
    expect(select().value).toBe('');
    expect(select().disabled).toBe(false);
    expect(statuses()).toContain('That did not save. Try again.');
  });
});

describe('Copy, Open and Update beside the controls', () => {
  it('Copy link copies the address, says Copied and records one copy', async () => {
    const s = server();
    vi.stubGlobal('fetch', s.fetcher);
    await draw();
    await click(COPY.copy);
    expect(writeText).toHaveBeenCalledWith(URL_);
    expect(statuses()).toContain('Copied');
    expect(s.posts()).toEqual([{ url: PATH, method: 'POST', body: { copied: true } }]);
  });

  it('a browser that refuses copying says so and records nothing', async () => {
    const s = server();
    vi.stubGlobal('fetch', s.fetcher);
    writeText.mockRejectedValueOnce(new Error('denied'));
    await draw();
    await click(COPY.copy);
    expect(statuses().join(' ')).toContain('did not allow copying');
    expect(s.posts()).toHaveLength(0);
  });

  it('Open is a link to the public report', async () => {
    vi.stubGlobal('fetch', server().fetcher);
    await draw();
    const open = [...host.querySelectorAll('a')].find((a) => a.textContent?.startsWith('Open'));
    expect(open?.getAttribute('href')).toBe('/r/a-link');
  });

  it('Update posts the check to mint and reads the page again', async () => {
    const s = server();
    vi.stubGlobal('fetch', s.fetcher);
    await draw();
    await click(COPY.update);
    expect(s.posts()).toEqual([
      { url: '/api/reports/mint', method: 'POST', body: { checkId: CHECK } },
    ]);
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
