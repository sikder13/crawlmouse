import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { register } from 'tsx/esm/api';
import { expect, test, type Page } from './pw';
import { QA_HOSTS } from '../../scripts/qa/accounts';
import { control, events, holdStripe, qa, shot, signIn, sql, STANDIN } from './walk';

/**
 * Journey 4 (CC-38 D4): `qa+agencytrial` starts the Agency trial (card taken at Checkout, then the
 * webhook), adds clients up to six, invites a developer scoped to one client; the developer sees only
 * that client; the owner makes a client report, shares it, the proof page opens signed out, and the
 * share is revoked; R-1 (journey step J3.6a): the owner schedules a client report, it is mailed with
 * its summary, fixes shipped and grade trend and the PDF attached, and its link opens the same
 * report signed out; then CC-37 D5: the developer sees no card digits and cannot publish a report.
 */
/**
 * supabase-js and pdf-lib are installed for apps/web only, and Node's ES module loader does not
 * import a package folder by path. A require anchored at apps/web resolves each by name from there.
 */
const appRequire = createRequire(new URL('../../apps/web/package.json', import.meta.url));
const { createClient } = appRequire(
  '@supabase/supabase-js',
) as typeof import('../../apps/web/node_modules/@supabase/supabase-js');
const { PDFDocument } = appRequire(
  'pdf-lib',
) as typeof import('../../apps/web/node_modules/pdf-lib');

const J = '4-agency';
const DEV = 'developer@walk.example';
/** The Agency trial's first client, as qa:seed adds it (scripts/qa/accounts.ts QA_HOSTS). */
const FIRST_CLIENT = QA_HOSTS.trialClient;
const CLIENTS = [2, 3, 4, 5, 6].map((n) => `client-${n}.walk.crawlmouse.com`);

test.describe.configure({ mode: 'serial' });

const agency = async () =>
  (
    await sql<{ id: string; state: string }>(
      `select a.id, a.state from public.accounts a join public.qa_accounts q on q.account_id = a.id
        where q.qa_key = 'agencytrial' and a.kind = 'agency'`,
    )
  )[0]!;

/**
 * Into the agency, acting in it. The agency is a second account. With no switch recorded, a person
 * lands by F-105 (lib/v2/account/seat-pick.ts `landingSeat`): the owner, whose personal account holds
 * no site (qa:seed puts the trial's client on the agency), lands in the one agency they own, so
 * `/agency` already acts in it. The developer, who only holds a seat on it, lands in their personal
 * account, and `/agency` offers the switch (AGENCY_COPY.open). Either way the rail then names it.
 */
async function openAgency(page: Page): Promise<void> {
  await page.goto('/agency');
  const open = page.getByRole('button', { name: 'Open QA Agency Trial' });
  const acting = page.getByRole('button', { name: 'Account: QA Agency Trial', exact: true });
  await expect(open.or(acting).first()).toBeVisible();
  if (await open.isVisible()) {
    await open.click();
    await page.waitForLoadState('networkidle');
  }
  await expect(acting).toBeVisible();
}

test('the Agency trial starts through Checkout and the webhook', async ({ page, context }) => {
  await signIn(context, qa('agencytrial'));
  expect((await agency()).state).toBe('free');
  await page.goto('/agency-trial');
  await shot(page, J, 'agency-trial');
  // Stripe's page stays unvisited (walk.ts holdStripe).
  const stripe = await holdStripe(page);
  const asked = page.waitForResponse(
    (r) => r.request().method() === 'POST' && r.url().includes('/api/agency-trial'),
  );
  // The form names the seeded first client; the agency's account already holds it, with its first
  // audit (qa:seed), so start_agency_trial_account keeps it whatever is typed here. The walk types a
  // name its preload resolves, so the route's SSRF admission passes.
  await page.getByLabel(/First client site/).fill('client-1.walk.crawlmouse.com');
  await page.getByRole('checkbox', { name: /I agree that after 14 days/ }).check();
  await page.getByRole('button', { name: 'Start a 14-day trial' }).click();
  expect((await asked).status()).toBeLessThan(400);
  await expect.poll(() => stripe.at(-1)).toMatch(/^https:\/\/checkout\.stripe\.com\/c\/pay\//);
  await shot(page, J, 'checkout-redirect');

  const sessions =
    await control<{ id: string; params: Record<string, unknown>; status: string }[]>('sessions');
  const open = sessions.filter((s) => s.status === 'open');
  expect(open).toHaveLength(1);
  // The trial's session takes a card and starts the trial (lib/billing/agency-trial.ts).
  expect(open[0]!.params.payment_method_collection).toBe('always');
  expect((open[0]!.params.subscription_data as Record<string, string>).trial_period_days).toBe(
    '14',
  );
  const delivered = await control<{ status: number; body: string }>('complete', {
    sessionId: open[0]!.id,
  });
  expect(delivered.status, delivered.body).toBe(200);
  expect((await agency()).state).toBe('agency_trial');

  // The trial is a second account; its owner, whose personal account holds no site, lands in it.
  await openAgency(page);
  await shot(page, J, 'matrix');

  // Five more clients through the matrix's form, to six.
  for (const host of CLIENTS) {
    await page.getByPlaceholder('example.com').fill(host);
    const added = page.waitForResponse(
      (r) => r.request().method() === 'POST' && r.url().endsWith('/api/sites'),
    );
    await page.getByRole('button', { name: /^Add a client site/ }).click();
    expect((await added).status()).toBeLessThan(400);
    await page.waitForLoadState('networkidle');
  }
  const six = await sql<{ host: string }>(
    `select host from public.sites where account_id = $1 and removed_at is null order by host`,
    [(await agency()).id],
  );
  expect(six.map((s) => s.host)).toEqual([FIRST_CLIENT, ...CLIENTS].sort());
  await shot(page, J, 'six-clients');
});

test('a developer invited to one client sees that client and no other', async ({
  page,
  context,
  browser,
}) => {
  await signIn(context, qa('agencytrial'));
  await openAgency(page);
  await page.goto('/seats');
  await shot(page, J, 'seats');
  await page.getByLabel('Their email address').fill(DEV);
  await page.getByLabel('Role', { exact: true }).selectOption({ label: 'Developer' });
  await page.getByLabel('Clients', { exact: true }).selectOption({ index: 1 });
  await page.getByRole('checkbox', { name: CLIENTS[1]! }).check();
  const invited = page.waitForResponse(
    (r) => r.request().method() === 'POST' && r.url().includes('/api/seats'),
  );
  await page.getByRole('button', { name: 'Send the invitation' }).click();
  expect((await invited).status()).toBeLessThan(400);
  await page.waitForLoadState('networkidle');
  await shot(page, J, 'invited');

  // The mail's link, minted as the mailer mints it from the recorded event (issue_seat_invite).
  const [mail] = (await events('seat.invite.requested')).slice(-1);
  expect(mail).toBeDefined();
  const [issued] = await sql<{ token: string }>(
    `select token from public.issue_seat_invite($1, $2, now())`,
    [mail!.data.seat_id, mail!.data.seq],
  );
  await control('user', { email: DEV });
  const dev = await browser.newContext();
  await signIn(dev, DEV);
  const devPage = await dev.newPage();
  await devPage.goto(`/invite/${issued!.token}`);
  await shot(devPage, J, 'invite-page');
  await devPage
    .getByRole('button', { name: /accept|join/i })
    .first()
    .click();
  await devPage.waitForLoadState('networkidle');
  await devPage.goto('/agency');
  await shot(devPage, J, 'developer-matrix');
  await expect(devPage.getByText(CLIENTS[1]!).first()).toBeVisible();
  for (const other of [FIRST_CLIENT, ...CLIENTS.filter((c) => c !== CLIENTS[1])]) {
    await expect(devPage.getByText(other)).toHaveCount(0);
  }
  // Not listed is not enough: another client's site page, opened by its address, is refused.
  const [other] = await sql<{ id: string }>(
    `select id from public.sites where host = $1 and removed_at is null`,
    [FIRST_CLIENT],
  );
  const refused = await devPage.goto(`/sites/${other!.id}`);
  expect(refused?.status()).toBe(404);
  await shot(devPage, J, 'developer-other-client');
  await dev.close();
});

test('a client report, its share link, the proof page signed out, and the share revoked', async ({
  page,
  context,
  browser,
}) => {
  await signIn(context, qa('agencytrial'));
  await openAgency(page);
  const host = CLIENTS[0]!;
  const [site] = await sql<{ id: string }>(
    `select id from public.sites where host = $1 and removed_at is null`,
    [host],
  );
  // Two finished checks: the first audit, then a re-check run from the site's page.
  await control('finish', { siteId: site!.id });
  await page.goto(`/sites/${site!.id}`);
  await page.getByRole('button', { name: 'Run a check now' }).first().click();
  await page.waitForLoadState('networkidle');
  await control('finish', { siteId: site!.id });

  await page.goto('/reports');
  await page.getByRole('combobox').first().selectOption({ label: host });
  await page.getByRole('button', { name: 'Show' }).click();
  await page.waitForLoadState('networkidle');
  await shot(page, J, 'reports-for-client');

  const made = page.waitForResponse(
    (r) => r.request().method() === 'POST' && r.url().includes('/api/reports'),
  );
  await page.getByRole('button', { name: 'Compare these two' }).click();
  expect((await made).status()).toBeLessThan(400);
  await page.waitForLoadState('networkidle');
  await page.goto('/reports');
  await shot(page, J, 'report-made');

  await page
    .getByRole('button', { name: /^Make share link/ })
    .first()
    .click();
  // The new link is shown once, for a short while, in the row.
  const shown = page.locator('code', { hasText: '/s/' }).first();
  await expect(shown).toBeVisible();
  await shot(page, J, 'share-link');
  const share = new URL((await shown.textContent())!.trim()).pathname;
  expect(share).toMatch(/^\/s\//);

  // Opened with no session: the proof page.
  const visitor = await browser.newContext();
  const outsider = await visitor.newPage();
  const opened = await outsider.goto(share);
  expect(opened?.status()).toBe(200);
  await expect(outsider.getByRole('heading', { level: 1 })).toBeVisible();
  await shot(outsider, J, 'proof-signed-out');

  // Revoked: the link answers 410.
  await page
    .getByRole('button', { name: /^Withdraw share link/ })
    .first()
    .click();
  await page.waitForLoadState('networkidle');
  await shot(page, J, 'revoked');
  const after = await outsider.goto(share);
  expect(after?.status()).toBe(410);
  await shot(outsider, J, 'proof-gone');
  await visitor.close();
});

/**
 * The client's contact, who receives the scheduled reports. The walk account is in its Agency
 * trial, and a trial account is issued a confirmation only when the contact is the owner's own
 * address (docs/specs/v2/31-agency.md, Sending, item 3), so the trial owner is the contact here.
 */
const CONTACT = qa('agencytrial');
const sha256 = (v: string) => createHash('sha256').update(v, 'utf8').digest('hex');
/** The app's directory: `renderPdf` reads its fonts from there (lib/v2/reports/pdf.ts FONT_DIR). */
const APP_DIR = fileURLToPath(new URL('../../apps/web/', import.meta.url));

/**
 * The mailer of a client report schedule as production wires it (lib/v2/mail/functions.ts
 * `productionReportMailHandlers`): the real store and report generator over the stand-in, as the
 * service role, and the real PDF renderer. Only the transport and the ledger are in memory: the
 * walk sends no mail, so the message is read where Resend would be handed it.
 */
async function reportMailer() {
  // Playwright's loader cannot take these modules: they import JSON with no import attribute
  // (lib/v2/fixtures.ts) and `server-only`, which the app does not install. tsx loads them, with the
  // QA CLI's hook resolving `server-only` to its stub (scripts/qa/server-only-hook.mjs). tsx's hooks
  // are on only while these load. (tsx's namespaced `tsImport` stalled on generate-run.ts here.)
  await import('../../scripts/qa/server-only-hook.mjs');
  const unregister = register();
  const load = <T>(path: string) => import(path) as Promise<T>;
  const loaded = Promise.all([
    load<typeof import('../../apps/web/lib/v2/mail/handlers')>(
      '../../apps/web/lib/v2/mail/handlers.ts',
    ),
    load<typeof import('../../apps/web/lib/v2/mail/memory')>(
      '../../apps/web/lib/v2/mail/memory.ts',
    ),
    load<typeof import('../../apps/web/lib/v2/mail/report-mail-store')>(
      '../../apps/web/lib/v2/mail/report-mail-store.ts',
    ),
    load<typeof import('../../apps/web/lib/v2/pipeline/load')>(
      '../../apps/web/lib/v2/pipeline/load.ts',
    ),
    load<typeof import('../../apps/web/lib/v2/reports/generate-run')>(
      '../../apps/web/lib/v2/reports/generate-run.ts',
    ),
    load<typeof import('../../apps/web/lib/v2/reports/pdf')>(
      '../../apps/web/lib/v2/reports/pdf.ts',
    ),
    load<typeof import('../../apps/web/lib/v2/reports/share-store')>(
      '../../apps/web/lib/v2/reports/share-store.ts',
    ),
  ]);
  let modules: Awaited<typeof loaded>;
  try {
    modules = await loaded;
  } finally {
    await unregister();
  }
  const [
    { reportMailHandlers },
    { memoryLedger, memoryTransport },
    { supabaseReportMailStore },
    { supabaseCheckReader },
    { generateReport, supabaseReportBucket, supabaseReportStore },
    { renderPdf },
    { supabaseShareFiles },
  ] = modules;
  // The app resolves its own copy of supabase-js; the client is the same at run time.
  const admin = createClient(STANDIN, process.env.SUPABASE_SERVICE_ROLE_KEY ?? '', {
    auth: { persistSession: false },
  }) as unknown as Parameters<typeof supabaseReportStore>[0];
  const transport = memoryTransport();
  const linkSecret = process.env.EMAIL_LINK_SECRET ?? '';
  const handlers = reportMailHandlers({
    mail: {
      ledger: memoryLedger(),
      transport,
      pepper: 'walk-mail-pepper-'.padEnd(40, '0'),
      now: () => new Date(),
      log: () => {},
    },
    store: supabaseReportMailStore({
      admin,
      generate: (reportId) =>
        generateReport(
          {
            store: supabaseReportStore(admin),
            bucket: supabaseReportBucket(admin),
            read: supabaseCheckReader(admin),
            home: `${process.env.WALK_BASE ?? 'http://localhost:3238'}/`,
          },
          reportId,
        ),
      files: supabaseShareFiles(admin),
      linkSecret,
    }),
    capture: async () => undefined,
    pauseLinks: linkSecret.length > 0,
    pdf: async (doc) => {
      const was = process.cwd();
      process.chdir(APP_DIR);
      try {
        return await renderPdf(doc);
      } finally {
        process.chdir(was);
      }
    },
  });
  return { handlers, transport };
}

/** The one token in `text` under `path`: `length` base64url characters and no more. */
function tokenIn(text: string, path: string, length: number): string {
  const found = [
    ...text.matchAll(new RegExp(`${path}([A-Za-z0-9_-]{${length}})(?![A-Za-z0-9_/-])`, 'g')),
  ].map((m) => m[1]!);
  expect(new Set(found).size, path).toBe(1);
  return found[0]!;
}

test('R-1: a scheduled client report is mailed with its PDF attached, and its link opens the same report', async ({
  page,
  context,
  browser,
}) => {
  await signIn(context, qa('agencytrial'));
  await openAgency(page);
  const { id: accountId } = await agency();
  // The client with two finished checks (the report test above ran the second).
  const [site] = await sql<{ id: string }>(
    `select id from public.sites where host = $1 and removed_at is null`,
    [CLIENTS[0]],
  );
  const [latest] = await sql<{ id: string }>(
    `select id from public.checks where site_id = $1 and status = 'finished'
      order by finished_at desc limit 1`,
    [site!.id],
  );
  await sql(`select public.set_client($1, $2, $3::jsonb)`, [
    site!.id,
    accountId,
    JSON.stringify({ client_contact_email: CONTACT }),
  ]);

  // The agency schedules the report through the Client reports page's own route.
  const saved = await page.evaluate(async (siteId) => {
    const r = await fetch(`/api/report-files/schedules/site/${siteId}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        cadence: 'weekly',
        isoWeekday: 1,
        timeLocal: '09:00',
        timezone: 'UTC',
        sendWhenUnchanged: true,
      }),
    });
    return { status: r.status, body: await r.text() };
  }, site!.id);
  expect(saved.status, saved.body).toBeLessThan(300);

  // The contact confirms from the confirmation mail's link: nothing is sent before that.
  const { handlers, transport } = await reportMailer();
  expect(await handlers.reportConfirm(site!.id, 'walk-r1')).toBe('sent');
  const confirm = tokenIn(transport.sent[0]!.text, '/s/confirm/', 43);
  await sql(`select public.confirm_report_recipient($1, now())`, [sha256(confirm)]);

  // The hourly run's report row for the latest check (schedules-run.ts writes it the same way), at
  // last week's Monday 09:00 UTC slot.
  const monday = new Date();
  monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7) - 7);
  monday.setUTCHours(9, 0, 0, 0);
  const [written] = await sql<{ r: { report_id: string } }>(
    `select public.write_client_report($1, $2, $3, now()) r`,
    [site!.id, monday.toISOString(), latest!.id],
  );
  const reportId = written!.r.report_id;

  expect(await handlers.clientReport(reportId)).toBe('sent');
  // A retried run sends nothing twice: the same idempotency key is claimed once.
  expect(await handlers.clientReport(reportId)).not.toBe('sent');
  const mails = transport.sent.filter((m) => m.idempotencyKey === `client_report:${reportId}`);
  expect(mails).toHaveLength(1);
  const m = mails[0]!;
  expect(m.to).toBe(qa('agencytrial'));

  // The email: the summary, the fixes shipped and the trend, in order, then the report link, the
  // attached file named, and the pause link.
  const at = (s: string) => m.text.indexOf(s);
  for (const s of [
    'Summary',
    'Fixes shipped since the last report',
    'Grade trend',
    'Open the report: ',
    'The report is attached as a PDF: ',
    'Pause these reports: ',
  ]) {
    expect(at(s), s).toBeGreaterThan(-1);
  }
  expect(at('Summary')).toBeLessThan(at('Fixes shipped since the last report'));
  expect(at('Fixes shipped since the last report')).toBeLessThan(at('Grade trend'));
  tokenIn(m.text, '/s/pause/', 43);

  // The PDF attached: a PDF file, named in the text, of the same document the link serves.
  expect(m.attachments).toHaveLength(1);
  const file = m.attachments![0]!;
  expect(file.filename).toMatch(/\.pdf$/);
  expect(m.text).toContain(`attached as a PDF: ${file.filename}.`);
  expect(Buffer.from(file.content).subarray(0, 5).toString('latin1')).toBe('%PDF-');
  const pdf = await PDFDocument.load(file.content, { updateMetadata: false });
  expect(pdf.getPageCount()).toBeGreaterThan(0);

  // The link, opened signed out: the same report, its three sections first.
  const share = tokenIn(m.text, '/s/', 22);
  const visitor = await browser.newContext();
  const reader = await visitor.newPage();
  const opened = await reader.goto(`/s/${share}`);
  expect(opened?.status()).toBe(200);
  await expect(reader.getByRole('heading', { level: 1 })).toHaveText(pdf.getTitle() ?? '');
  const h2 = await reader.getByRole('heading', { level: 2 }).allInnerTexts();
  expect(h2.slice(0, 3).map((h) => h.trim())).toEqual([
    'Summary',
    'Fixes shipped since the last report',
    'Grade trend',
  ]);
  // Each summary sentence the email gives is on the page.
  const summary = m.text.split('\n\n').find((b) => b.startsWith('Summary\n'))!;
  for (const line of summary.split('\n').slice(1)) {
    await expect(reader.getByText(line, { exact: true }).first()).toBeVisible();
  }
  await shot(reader, J, 'client-report-signed-out');
  await visitor.close();
});

test('the developer sees no card digits and cannot publish a report; the owner can (CC-37 D5)', async ({
  page,
  context,
  browser,
}) => {
  // The card's last four as the webhook would hold them (CC-39 F8 writes them; the walk sets them).
  const DIGITS = ['4', '2', '4', '2'].join('');
  const { id: accountId } = await agency();
  await sql(`update public.accounts set card_last4 = $1 where id = $2`, [DIGITS, accountId]);
  const [site] = await sql<{ id: string }>(
    `select id from public.sites where host = $1 and removed_at is null`,
    [CLIENTS[1]],
  );
  await control('finish', { siteId: site!.id });
  const [check] = await sql<{ id: string }>(
    `select id from public.checks where site_id = $1 and status = 'finished' order by finished_at desc limit 1`,
    [site!.id],
  );
  /** A same-origin POST from the page, as its own forms send one. */
  const mint = (p: Page) =>
    p.evaluate(async (checkId) => {
      const r = await fetch('/api/reports/mint', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ checkId }),
      });
      return { status: r.status, body: await r.text() };
    }, check!.id);

  const dev = await browser.newContext();
  await signIn(dev, DEV);
  const devPage = await dev.newPage();
  // Into the agency, as the developer acts in it: its rail is where the trial's billing card shows.
  await openAgency(devPage);
  await expect(devPage.getByText('QA Agency Trial').first()).toBeVisible();
  await shot(devPage, J, 'developer-card');
  expect(await devPage.locator('body').innerText()).not.toContain(DIGITS);
  const refused = await mint(devPage);
  expect(refused.status, refused.body).toBe(403);
  expect(refused.body).toContain('role_refused');
  await dev.close();

  await signIn(context, qa('agencytrial'));
  await openAgency(page);
  // Not shown to the developer, and shown to the owner: the digits are on the page that reads them.
  await page.goto('/settings/plan');
  // The settings loading screen shows first; wait for the plan page itself before reading it.
  // Wait for the digits to be visible: the streamed segment holds them hidden before the swap.
  await expect(page.getByText(DIGITS).first()).toBeVisible();
  await shot(page, J, 'owner-card');
  expect(await page.locator('body').innerText()).toContain(DIGITS);
  const minted = await mint(page);
  expect(minted.status, minted.body).toBeLessThan(300);
});
