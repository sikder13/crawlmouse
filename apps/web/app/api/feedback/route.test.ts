/** POST /api/feedback (issue #499): who may send, what is stored, and the event that mails it. */
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StatusScreen } from '@/components/v2/screens/status/StatusScreen';
import { FEEDBACK_MESSAGE_MAX } from '@/lib/v2/copy/feedback';

const ID = 'd0000000-0000-4000-8000-000000000009';

const h = vi.hoisted(() => ({
  user: null as { id: string; email?: string } | null,
  allowed: true,
  insertError: null as { message: string } | null,
  sendFails: false,
  inserted: [] as unknown[],
  sent: [] as unknown[],
  buckets: [] as string[],
}));

vi.mock('@/lib/supabase/server', () => ({
  supabaseServer: async () => ({ auth: { getUser: async () => ({ data: { user: h.user } }) } }),
}));
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    from: (table: string) => ({
      insert: (row: unknown) => {
        h.inserted.push([table, row]);
        return {
          select: () => ({
            single: async () => ({ data: h.insertError ? null : { id: ID }, error: h.insertError }),
          }),
        };
      },
    }),
  }),
}));
vi.mock('@/lib/inngest', () => ({
  inngest: {
    send: async (e: unknown) => {
      if (h.sendFails) throw new Error('inngest is down');
      h.sent.push(e);
    },
  },
}));
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: async (key: string) => {
    h.buckets.push(key);
    return { allowed: h.allowed };
  },
}));

import { POST } from './route';

const post = (body: unknown) =>
  POST(
    new Request('https://crawlmouse.com/api/feedback', {
      method: 'POST',
      headers: { origin: 'https://crawlmouse.com', 'content-type': 'application/json' },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
  );

describe('POST /api/feedback', () => {
  beforeEach(() => {
    vi.stubEnv('V2_CHECKS_PUBLIC', '1');
    Object.assign(h, {
      user: { id: 'u1', email: 'reader@site.example' },
      allowed: true,
      insertError: null,
      sendFails: false,
      inserted: [],
      sent: [],
      buckets: [],
    });
  });
  afterEach(() => vi.unstubAllEnvs());

  it('stores the message under the session’s own address and names only the row in the event', async () => {
    const res = await post({ message: '  The map is blank.  ', kind: 'Bug' });
    expect(res.status).toBe(200);
    expect(h.inserted).toEqual([
      [
        'contact_requests',
        { email: 'reader@site.example', note: 'Kind: Bug\n\nThe map is blank.' },
      ],
    ]);
    expect(h.sent).toEqual([
      {
        id: `email.requested:feedback:${ID}`,
        name: 'email.requested',
        data: { template: 'feedback', contactId: ID },
      },
    ]);
    expect(h.buckets).toEqual(['feedback:user:u1']);
  });

  it('the kind is optional, and the longest message with a kind fits the column’s 2000', async () => {
    await post({ message: 'Hello' });
    expect(h.inserted[0]).toEqual([
      'contact_requests',
      { email: 'reader@site.example', note: 'Hello' },
    ]);
    const longest = { message: 'x'.repeat(FEEDBACK_MESSAGE_MAX), kind: 'Confusing' };
    expect((await post(longest)).status).toBe(200);
    const [, row] = h.inserted[1] as [string, { note: string }];
    expect(row.note.length).toBeLessThanOrEqual(2000);
  });

  it.each([
    ['an empty message', { message: '   ' }],
    ['no message', {}],
    ['a message too long', { message: 'x'.repeat(FEEDBACK_MESSAGE_MAX + 1) }],
    ['a kind not listed', { message: 'Hi', kind: 'Praise' }],
    ['an address of the caller’s choosing', { message: 'Hi', email: 'other@site.example' }],
    ['a body that is not JSON', 'message=Hi'],
  ])('refuses %s with 400 and stores nothing', async (_n, body) => {
    expect((await post(body)).status).toBe(400);
    expect(h.inserted).toEqual([]);
  });

  it('is a 401 without a session, a 429 past the day’s limit and a 404 with the mailer off', async () => {
    h.allowed = false;
    expect((await post({ message: 'Hi' })).status).toBe(429);
    h.user = null;
    expect((await post({ message: 'Hi' })).status).toBe(401);
    vi.stubEnv('V2_CHECKS_PUBLIC', '');
    expect((await post({ message: 'Hi' })).status).toBe(404);
    expect(h.inserted).toEqual([]);
    expect(h.sent).toEqual([]);
  });

  it('sends the button’s own form (no script) to a page with the support address, storing nothing', async () => {
    vi.stubEnv('V2_CHECKS_PUBLIC', '');
    h.user = null;
    const res = await POST(
      new Request('https://crawlmouse.com/api/feedback', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: '',
      }),
    );
    expect([res.status, res.headers.get('location')]).toEqual([303, '/status']);
    expect(h.inserted).toEqual([]);
    expect(h.sent).toEqual([]);
    const page = StatusScreen({ report: { ok: true, version: '0', commit: null } });
    expect(renderToStaticMarkup(page)).toContain('href="mailto:support@crawlmouse.com"');
  });

  it('does not answer ok when the row or the event fails', async () => {
    h.sendFails = true;
    await expect(post({ message: 'Hi' })).rejects.toThrow('inngest is down');
    h.insertError = { message: 'db down' };
    await expect(post({ message: 'Hi' })).rejects.toThrow('contact_requests insert failed');
  });
});
