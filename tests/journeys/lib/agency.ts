import { expect, type BrowserContext, type Page } from '../pw';
import { stagingAdmin } from './accounts';
import { person, type Person } from './people';
import { waitForResult } from './pro';
import { assertCheckableSite } from './sites';

/**
 * U-1's agency journeys (AJ1–AJ3): a new Agency trial customer on staging, made the way a customer
 * makes one. A J3 test person (`qa+j3-…@lab.crawlmouse.com`, lib/accounts.ts) starts the trial on
 * /agency-trial, gives a card on Stripe's own Checkout page with Stripe's test card (staging's Stripe is
 * in test mode), and comes back; the trial is read from the account's state. Nothing here writes a
 * plan, and every site it adds passes lib/sites.ts.
 */
export interface AgencyCustomer extends Person {
  /** The agency account, the person's second account. */
  agencyId: string;
  agencyName: string;
}

const MINUTE = 60_000;
/** Stripe's documented test card, which staging's test-mode Checkout accepts. */
const TEST_CARD = { number: '4242424242424242', expiry: '12 / 34', cvc: '123', postal: '10001' };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Fills a Checkout field when the page shows it: Stripe shows some fields by country only. */
async function fillIfShown(page: Page, selector: string, value: string): Promise<void> {
  const field = page.locator(selector).first();
  if (await field.isVisible().catch(() => false)) await field.fill(value);
}

/** The agency account `userId` owns, once its trial has started (Checkout, then the webhook). */
async function agencyOf(userId: string, waitMs: number): Promise<{ id: string; state: string }> {
  const admin = stagingAdmin();
  const end = Date.now() + waitMs;
  for (;;) {
    const { data } = await admin
      .from('seats')
      .select('account_id, accounts!inner(id, kind, state)')
      .eq('user_id', userId)
      .eq('status', 'active')
      .eq('accounts.kind', 'agency');
    const row = (data ?? [])[0] as { accounts: { id: string; state: string } } | undefined;
    if (row && row.accounts.state === 'agency_trial') return row.accounts;
    if (Date.now() > end) {
      throw new Error(
        `the Agency trial did not start: ${row ? `state ${row.accounts.state}` : 'no agency account'}`,
      );
    }
    await sleep(3000);
  }
}

/**
 * A new person who starts the Agency trial through /agency-trial and Checkout, then opens the agency
 * from /agency. `firstClient` is the trial form's first client site; it is stored, not checked.
 */
export async function agencyCustomer(
  context: BrowserContext,
  baseURL: string,
  n: number,
  firstClient: string,
): Promise<AgencyCustomer> {
  assertCheckableSite(firstClient);
  const who = await person(context, baseURL, 'j3', n);
  const agencyName = `QA Agency ${who.email.split('@')[0]!.split('+')[1]}`;
  const { page } = who;
  await page.goto('/agency-trial');
  await page.getByLabel('Agency name', { exact: false }).first().fill(agencyName);
  await page.getByLabel(/First client site/).fill(firstClient);
  await page.getByRole('checkbox', { name: /I agree that after 14 days/ }).check();
  await page.getByRole('button', { name: 'Start a 14-day trial' }).click();
  await page.waitForURL(/^https:\/\/checkout\.stripe\.com\//, { timeout: 45_000 });
  await fillIfShown(page, '#cardNumber', TEST_CARD.number);
  await fillIfShown(page, '#cardExpiry', TEST_CARD.expiry);
  await fillIfShown(page, '#cardCvc', TEST_CARD.cvc);
  await fillIfShown(page, '#billingName', agencyName);
  await fillIfShown(page, '#billingPostalCode', TEST_CARD.postal);
  await page.locator('button[type="submit"]').first().click();
  await page.waitForURL((u) => u.origin === new URL(baseURL).origin, { timeout: 90_000 });
  const agency = await agencyOf(who.userId, 2 * MINUTE);
  await openAgency(page, agencyName);
  return { ...who, agencyId: agency.id, agencyName };
}

/** The agency is a second account: the browser acts in the personal one until it opens the agency. */
export async function openAgency(page: Page, name: string): Promise<void> {
  await page.goto('/agency');
  const open = page.getByRole('button', { name: `Open ${name}` });
  if (await open.isVisible().catch(() => false)) {
    await open.click();
    await page.waitForLoadState('networkidle');
  }
  await expect(page.locator('[data-v2-account-shell]'), 'the agency workspace opens').toHaveCount(
    1,
  );
}

/**
 * Adds a client site through the Clients page's own form, which starts its first check at once, and
 * returns the site's id.
 */
export async function addClient(who: AgencyCustomer, host: string): Promise<string> {
  assertCheckableSite(host);
  const { page } = who;
  await page.goto('/agency');
  await page.getByPlaceholder('example.com').fill(host);
  const added = page.waitForResponse(
    (r) => r.request().method() === 'POST' && r.url().endsWith('/api/sites'),
  );
  await page.getByRole('button', { name: /^Add a client site/ }).click();
  const status = (await added).status();
  // Until staging has a queue the route commits the site and its send then throws (F-168, lib/people.ts).
  expect(status < 400 || status === 500, `adding ${host} answers ${status}`).toBe(true);
  await page.waitForLoadState('networkidle');
  const { data } = await stagingAdmin()
    .from('sites')
    .select('id')
    .eq('account_id', who.agencyId)
    .eq('host', host)
    .is('removed_at', null)
    .maybeSingle();
  if (!data) throw new Error(`no client site for ${host}`);
  return data.id as string;
}

/** The site's latest check queued at or after `since`, once it has a result. */
export async function checkSince(siteId: string, since: number, waitMs: number) {
  const admin = stagingAdmin();
  const end = Date.now() + waitMs;
  for (;;) {
    const { data } = await admin
      .from('checks')
      .select('id, queued_at')
      .eq('site_id', siteId)
      .gte('queued_at', new Date(since).toISOString())
      .order('queued_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (data) {
      const status = await waitForResult(data.id as string, Math.max(0, end - Date.now()));
      return { id: data.id as string, status };
    }
    if (Date.now() > end)
      throw new Error(`no check of ${siteId} started in ${waitMs / MINUTE} min`);
    await sleep(5000);
  }
}

/** Asks for a check of the site now, as the site page's "Run a check now" does. */
export async function recheck(who: Person, siteId: string): Promise<void> {
  const status = await who.page.evaluate(
    async (id) => (await fetch(`/api/sites/${id}/checks`, { method: 'POST' })).status,
    siteId,
  );
  expect(status < 300, `a re-check of ${siteId} is asked for (${status})`).toBe(true);
}

/** Removes a site the step kept, so no lab site stays watched. */
export async function removeClient(who: Person, siteId: string): Promise<void> {
  const status = await who.page.evaluate(
    async (id) =>
      (
        await fetch(`/api/sites/${id}`, {
          method: 'DELETE',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ confirm: 'remove' }),
        })
      ).status,
    siteId,
  );
  expect(status, `the step's site ${siteId} is removed`).toBe(200);
}
