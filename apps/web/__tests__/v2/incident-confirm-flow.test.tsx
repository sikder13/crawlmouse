/**
 * Issue #663, end to end with lab-site data (shop.lab.crawlmouse.com): an incident email's link,
 * opened signed out, through the sign-in's return path, to the confirmation, its press, the route,
 * the database, and the page read again, by the refresh the save asks for (issue #783) and by the link
 * opened once more. The route, the readers and the component are the ones that ship. The browser is
 * jsdom's, and `draw` below does what the page does with them; the page itself, with its header, is
 * tested in app/alerts/[id]/stored.db.test.tsx.
 */
import { JSDOM } from 'jsdom';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  db: null as unknown,
  userId: null as string | null,
  refresh: vi.fn(),
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: h.refresh }) }));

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

import { act } from 'react';
import type { Root } from 'react-dom/client';
import { POST } from '../../app/api/incidents/[id]/state/route';
import { LiveActions } from '../../components/v2/screens/account/LiveActions';
import { IncidentConfirm } from '../../components/v2/screens/alerts/IncidentConfirm';
import {
  incidentLoginPath,
  pendingConfirm,
} from '../../components/v2/screens/alerts/incident-confirm';
import { safeNextPath } from '../../lib/safe-next-path';
import { readIncidentForPage } from '../../lib/v2/monitor/incident-state';
import {
  incidentsWorld,
  type IncidentsWorld,
} from '../../lib/v2/monitor/test-support/incidents-world';
import { postgrestOver } from '../helpers/postgrest-pglite';

const ORIGIN = 'https://crawlmouse.com';
let w: IncidentsWorld;
let root: Root | null = null;
let host: HTMLElement;
const posts: string[] = [];

beforeAll(async () => {
  w = await incidentsWorld();
  h.db = w.db;
}, 300_000);
afterAll(async () => w.db.close());

beforeEach(() => {
  vi.stubEnv('V2_MONITORING_ENGINE', '1');
  vi.stubEnv('V2_INCIDENT_ALERTS', '1');
  const { window } = new JSDOM('<main></main>', { url: ORIGIN });
  vi.stubGlobal('window', window);
  vi.stubGlobal('document', window.document);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = window.document.querySelector('main')!;
  posts.length = 0;
  vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
    posts.push(path);
    const id = /^\/api\/incidents\/([^/]+)\/state$/.exec(path)![1]!;
    return POST(
      new Request(ORIGIN + path, {
        ...init,
        headers: { ...(init.headers as Record<string, string>), origin: ORIGIN },
      }),
      { params: Promise.resolve({ id }) },
    );
  });
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

/** Opens an address as the incident page: sent to sign in, or drawn; answers where it was sent. */
async function open(address: string): Promise<string | null> {
  const url = new URL(address, ORIGIN);
  const id = /^\/alerts\/([^/]+)$/.exec(url.pathname)![1]!;
  const confirm = url.searchParams.get('confirm') ?? undefined;
  if (h.userId === null) return incidentLoginPath(id, confirm);
  await act(async () => root?.unmount());
  const { createRoot } = await import('react-dom/client');
  root = createRoot(host);
  await draw(id, confirm);
  return null;
}

/** Reads the incident and draws it over what is on screen, as opening and refreshing the page do. */
async function draw(id: string, confirm: string | undefined): Promise<void> {
  const userId = h.userId!;
  const read = await readIncidentForPage(
    {
      session: postgrestOver(w.db, { as: { userId } }),
      admin: postgrestOver(w.db),
      env: process.env,
      now: new Date(),
    },
    userId,
    id,
  );
  await act(async () =>
    root!.render(
      <LiveActions>
        <IncidentConfirm incidentId={id} action={pendingConfirm(read?.incident ?? null, confirm)} />
      </LiveActions>,
    ),
  );
}

describe('an incident email’s link, end to end', () => {
  it.each([
    ['acknowledge', 'I’m on it', { closed_at: null, close_reason: null }],
    ['intended', 'This is intended', { close_reason: 'accepted' }],
  ])('?confirm=%s: signed out, signed in, confirmed, reloaded', async (word, label, after) => {
    const id = await w.open();
    const link = `/alerts/${id}?confirm=${word}`;
    const stored = await w.incident(id);

    // Signed out: to the sign-in, which reads its return path back through safeNextPath.
    h.userId = null;
    const login = (await open(link))!;
    const next = safeNextPath(new URL(login, ORIGIN).searchParams.get('next'))!;
    expect(next).toBe(link);

    // Signed in and back: the action is ready, and still nothing is stored or sent.
    h.userId = w.userId;
    await open(next);
    const button = host.querySelector('button')!;
    expect(button.textContent).toBe(label);
    expect(posts).toEqual([]);
    expect(await w.incident(id)).toEqual(stored);

    let refreshed: Promise<void> | null = null;
    h.refresh.mockReset().mockImplementation(() => {
      refreshed = draw(id, word);
    });
    await act(async () => button.click());
    await vi.waitFor(() =>
      act(async () => expect(host.querySelector('[role="status"]')!.textContent).toMatch(/^Saved/)),
    );
    // Refreshed once, with the answer stored: what was said stays, and nothing is sent again.
    expect(h.refresh).toHaveBeenCalledTimes(1);
    await refreshed;
    expect(host.querySelector('[role="status"]')!.textContent).toMatch(/^Saved/);
    expect(host.querySelector('button')).toBeNull();
    expect(posts).toHaveLength(1);
    const saved = await w.incident(id);
    expect(saved).toMatchObject(after);
    expect(word === 'intended' ? saved.accepted_by : saved.acknowledged_by).toBe(w.seatId);

    // The same link again: it is stored, so nothing is pending, and opening it changes nothing.
    await open(link);
    expect(host.innerHTML).toBe('');
    expect(posts).toHaveLength(1);
    expect(await w.incident(id)).toEqual(saved);
  });
});
