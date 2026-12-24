import type { PGlite } from '@electric-sql/pglite';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyAllMigrations, asRole, freshDb } from '@/__tests__/helpers/pglite-migrations';
import {
  applyReportOptionsSql,
  rollBackReportOptionsSql,
} from '@/__tests__/helpers/report-options-sql';
import {
  addSeat,
  adminOver,
  keptSite,
  makePaid,
  person,
  sessionOver,
  type Person,
} from '@/lib/v2/account/sites-test-support';

// S-531: what a client's report shows, saved and read, and the account's templates of it. The
// session and service-role clients are the PostgREST stand-in over PGlite with every migration and
// the proposed SQL applied, so `is_member_for_site`, `seat_may`, the grants and the constraints run
// for real.

const h = vi.hoisted(() => ({
  db: null as unknown as PGlite,
  user: null as { id: string; email: string } | null,
  log: [] as string[],
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase/server', () => ({
  supabaseServer: async () => sessionOver(h.db, h.user),
}));
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => {
    h.log.push('supabaseAdmin');
    return adminOver(h.db);
  },
}));

import { DEFAULT_OPTIONS, TEMPLATES_MAX } from '@/lib/v2/reports/client-report-options';
import { readReportSettings, readReportSetup } from '@/lib/v2/reports/client-report-options-store';
import { PATCH, POST, PUT } from './route';

const ORIGIN = 'https://crawlmouse.com';

beforeAll(async () => {
  h.db = await freshDb();
  await applyAllMigrations(h.db);
  await applyReportOptionsSql(h.db);
}, 300_000);
afterAll(async () => {
  await h.db?.close();
});
beforeEach(() => {
  h.user = null;
  h.log.length = 0;
  vi.stubEnv('V2_CHECKS_PUBLIC', '1');
  vi.stubEnv('NEXT_PUBLIC_BASE_URL', ORIGIN);
});
afterEach(() => vi.unstubAllEnvs());

const as = (p: Pick<Person, 'id' | 'email'> | null) => {
  h.user = p && { id: p.id, email: p.email };
};

function request(siteId: string, method: string, body: string, type: string) {
  return new Request(`${ORIGIN}/api/report-files/schedules/site/${siteId}/options`, {
    method,
    headers: { origin: ORIGIN, 'content-type': type },
    body,
  });
}
const ctx = (siteId: string) => ({ params: Promise.resolve({ siteId }) });

const ALL = ['summary', 'fixes', 'trend', 'grades', 'changes', 'access', 'nojs'];
const WHOLE = { sections: ALL, introNote: null, coverPage: false };

const put = (siteId: string, body: unknown = WHOLE) =>
  PUT(request(siteId, 'PUT', JSON.stringify(body), 'application/json'), ctx(siteId));
const use = (siteId: string, templateId: string) =>
  PATCH(request(siteId, 'PATCH', JSON.stringify({ templateId }), 'application/json'), ctx(siteId));
const form = (siteId: string, fields: Record<string, string>) =>
  POST(
    request(
      siteId,
      'POST',
      new URLSearchParams(fields).toString(),
      'application/x-www-form-urlencoded',
    ),
    ctx(siteId),
  );

const settings = (accountId: string, siteId: string) =>
  readReportSettings(adminOver(h.db), { siteId, accountId });

/** Every row of both tables, for a refusal that must leave them as they were. */
const stored = async () => [
  (await h.db.query('select * from public.client_report_options order by site_id')).rows,
  (await h.db.query('select * from public.report_templates order by id')).rows,
];

interface Agency {
  owner: Person;
  accountId: string;
  siteId: string;
  otherSiteId: string;
}

async function agency(tier: 'pro' | 'agency' = 'agency'): Promise<Agency> {
  const owner = await person(h.db, 'owner');
  await makePaid(h.db, owner.accountId, tier);
  const site = await keptSite(h.db, owner.accountId);
  const other = await keptSite(h.db, owner.accountId);
  return { owner, accountId: owner.accountId, siteId: site.id, otherSiteId: other.id };
}

describe('what a client’s report shows', () => {
  it('saves the sections an agency chose, and reads the choice back', async () => {
    const a = await agency();
    as(a.owner);
    expect((await settings(a.accountId, a.siteId))?.options).toEqual(DEFAULT_OPTIONS);
    const res = await put(a.siteId, { ...WHOLE, sections: ['grades', 'summary', 'access'] });
    expect(res.status).toBe(200);
    expect((await settings(a.accountId, a.siteId))?.options).toEqual({
      hidden: ['fixes', 'trend', 'changes', 'nojs'],
      introNote: null,
      coverPage: false,
    });
    // The account's other client keeps the whole report.
    expect((await settings(a.accountId, a.otherSiteId))?.options).toEqual(DEFAULT_OPTIONS);
    // A later save is the choice in full, not added to the one before.
    await put(a.siteId);
    expect((await settings(a.accountId, a.siteId))?.options).toEqual(DEFAULT_OPTIONS);
  });

  it('reads the page’s form: a box not posted is off, and the answer is a notice', async () => {
    const a = await agency();
    as(a.owner);
    const res = await form(a.siteId, {
      _method: 'PUT',
      section_summary: 'on',
      section_trend: 'on',
      introNote: 'Hello,\r\n\r\nthis month in short.\u0007\u202E',
      coverPage: 'on',
      templateName: '',
    });
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/agency/reports?notice=report_options_saved');
    expect(await settings(a.accountId, a.siteId)).toEqual({
      options: {
        hidden: ['fixes', 'grades', 'changes', 'access', 'nojs'],
        introNote: 'Hello,\n\nthis month in short.',
        coverPage: true,
      },
      templates: [],
    });
  });

  it.each([
    ['no section that each report has', { ...WHOLE, sections: ['changes', 'access', 'nojs'] }],
    ['a section there is not', { ...WHOLE, sections: ['summary', 'prices'] }],
    ['a note over 1,000 characters', { ...WHOLE, introNote: 'x'.repeat(1001) }],
    ['a template name over 60', { ...WHOLE, templateName: 'x'.repeat(61) }],
    ['a field that is not one of its own', { ...WHOLE, accountId: 'x' }],
  ])('refuses %s, and writes nothing', async (_, body) => {
    const a = await agency();
    as(a.owner);
    const before = await stored();
    const res = await put(a.siteId, body);
    expect([res.status, await res.json()]).toEqual([400, { code: 'report_options_invalid' }]);
    expect(await stored()).toEqual(before);
  });
});

describe('templates', () => {
  it('keeps the options as a template, and uses it for another client', async () => {
    const a = await agency();
    as(a.owner);
    const chosen = { sections: ['summary', 'grades'], introNote: 'Our note.', coverPage: true };
    expect((await put(a.siteId, { ...chosen, templateName: '  Monthly   retainer ' })).status).toBe(
      200,
    );
    const { templates, options } = (await settings(a.accountId, a.siteId))!;
    expect(templates.map((t) => t.name)).toEqual(['Monthly retainer']);

    const res = await form(a.otherSiteId, { _method: 'PATCH', templateId: templates[0]!.id });
    expect(res.headers.get('location')).toBe('/agency/reports?notice=report_template_used');
    expect((await settings(a.accountId, a.otherSiteId))?.options).toEqual(options);

    // Saved again under its name it is replaced, and the client it was used for stays as it was.
    await put(a.siteId, { ...WHOLE, templateName: 'Monthly retainer' });
    expect((await settings(a.accountId, a.siteId))?.templates).toEqual(templates);
    expect((await settings(a.accountId, a.otherSiteId))?.options).toEqual(options);
    await use(a.otherSiteId, templates[0]!.id);
    expect((await settings(a.accountId, a.otherSiteId))?.options).toEqual(DEFAULT_OPTIONS);
  });

  it('keeps a bounded number: past it a new name is refused with nothing changed', async () => {
    const a = await agency();
    as(a.owner);
    await h.db.query(
      `insert into public.report_templates (account_id, name)
         select $1, 'T' || n from generate_series(1, $2::int) n`,
      [a.accountId, TEMPLATES_MAX],
    );
    const before = await stored();
    const full = await put(a.siteId, { ...WHOLE, coverPage: true, templateName: 'One more' });
    expect([full.status, await full.json()]).toEqual([409, { code: 'report_templates_full' }]);
    expect(await stored()).toEqual(before);
    expect((await put(a.siteId, { ...WHOLE, templateName: 'T1' })).status).toBe(200);
  });
});

describe('one agency and another', () => {
  it('cannot read or change another agency’s options or templates', async () => {
    const [a, b] = [await agency(), await agency()];
    as(a.owner);
    await put(a.siteId, { ...WHOLE, introNote: 'For A’s client.', templateName: 'A’s own' });
    const template = (await settings(a.accountId, a.siteId))!.templates[0]!;
    const before = await stored();
    h.log.length = 0;

    as(b.owner);
    // A's site is not found, before the service-role client is made.
    expect((await put(a.siteId)).status).toBe(404);
    expect((await use(a.siteId, template.id)).status).toBe(404);
    expect(h.log).toEqual([]);
    // A's template does not reach B's own site, and is answered as one that does not exist.
    const taken = await use(b.siteId, template.id);
    expect([taken.status, await taken.json()]).toEqual([409, { code: 'report_template_gone' }]);
    expect(await stored()).toEqual(before);

    // What B's page reads holds nothing of A's, even asked for A's site under B's account.
    expect(await settings(b.accountId, b.siteId)).toEqual({
      options: DEFAULT_OPTIONS,
      templates: [],
    });
    expect(await settings(b.accountId, a.siteId)).toEqual({
      options: DEFAULT_OPTIONS,
      templates: [],
    });
    // B's template of the same name is B's.
    await put(b.siteId, { ...WHOLE, templateName: 'A’s own' });
    expect((await settings(a.accountId, a.siteId))!.options.introNote).toBe('For A’s client.');
    expect((await settings(b.accountId, b.siteId))!.templates[0]!.id).not.toBe(template.id);
  });

  it('the database gives neither table to a signed-in or a signed-out client, its owner among them', async () => {
    const a = await agency();
    as(a.owner);
    await put(a.siteId, { ...WHOLE, templateName: 'Mine' });
    for (const table of ['client_report_options', 'report_templates']) {
      for (const [role, id] of [
        ['authenticated', a.owner.id],
        ['anon', null],
      ] as const) {
        for (const sql of [
          `select * from public.${table}`,
          `update public.${table} set cover_page = true`,
          `delete from public.${table}`,
        ]) {
          await expect(
            asRole(h.db, role, id, (tx) => tx.query(sql)),
            `${role}: ${sql}`,
          ).rejects.toMatchObject({ code: '42501' });
        }
      }
      const { rows } = await h.db.query(
        `select relrowsecurity as rls from pg_class where oid = $1::regclass`,
        [`public.${table}`],
      );
      expect(rows).toEqual([{ rls: true }]);
    }
  });

  it('the database refuses a row that puts one agency’s site under another’s account', async () => {
    const [a, b] = [await agency(), await agency()];
    await expect(
      h.db.query(`insert into public.client_report_options (site_id, account_id) values ($1, $2)`, [
        a.siteId,
        b.accountId,
      ]),
    ).rejects.toMatchObject({ code: '23503' });
  });
});

describe('who in the account may', () => {
  it('refuses a developer whose seat covers the site: 403 role_refused, nothing written', async () => {
    const a = await agency();
    const developer = await person(h.db, 'developer');
    await addSeat(h.db, a.accountId, developer, 'developer', [a.siteId]);
    as(developer);
    const before = await stored();
    const res = await put(a.siteId);
    expect([res.status, await res.json()]).toEqual([403, { code: 'role_refused' }]);
    expect(h.log).toEqual([]);
    expect(await stored()).toEqual(before);
  });

  it('lets an account manager change the clients in their seat, and finds no other', async () => {
    const a = await agency();
    const manager = await person(h.db, 'manager');
    await addSeat(h.db, a.accountId, manager, 'account_manager', [a.siteId]);
    as(manager);
    expect((await put(a.siteId)).status).toBe(200);
    expect((await put(a.otherSiteId)).status).toBe(404);
  });

  it('is 401 signed out, 402 below Agency, and 404 while the flag is off', async () => {
    const [a, pro] = [await agency(), await agency('pro')];
    expect((await put(a.siteId)).status).toBe(401);
    as(pro.owner);
    expect((await put(pro.siteId)).status).toBe(402);
    as(a.owner);
    vi.stubEnv('V2_CHECKS_PUBLIC', '');
    expect((await put(a.siteId)).status).toBe(404);
    expect(h.log).toEqual([]);
  });
});

describe('the tables', () => {
  it('drop an account’s rows when it is marked deleted, and no other account’s', async () => {
    const [a, b] = [await agency(), await agency()];
    for (const x of [a, b]) {
      as(x.owner);
      await put(x.siteId, { ...WHOLE, introNote: 'A note.', templateName: 'Mine' });
    }
    await h.db.query(`update public.accounts set deleted_at = now() where id = $1`, [a.accountId]);
    const [options, templates] = (await stored()) as { account_id: string }[][];
    for (const rows of [options!, templates!]) {
      expect(rows.some((r) => r.account_id === a.accountId)).toBe(false);
      expect(rows.some((r) => r.account_id === b.accountId)).toBe(true);
    }
  });

  // Last: it rolls the proposed SQL back.
  it('until they exist, a report is made whole, the page has no form, and a save is 503', async () => {
    const a = await agency();
    as(a.owner);
    await rollBackReportOptionsSql(h.db);
    expect(await settings(a.accountId, a.siteId)).toBeNull();
    expect(
      await readReportSetup(adminOver(h.db), { siteId: a.siteId, accountId: a.accountId }),
    ).toEqual({ options: DEFAULT_OPTIONS, cover: null });
    for (const res of [
      await put(a.siteId),
      await put(a.siteId, { ...WHOLE, templateName: 'Mine' }),
      await use(a.siteId, a.siteId),
    ]) {
      expect([res.status, await res.json()]).toEqual([503, { code: 'report_options_unavailable' }]);
    }
  });
});
