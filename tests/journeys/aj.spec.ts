import { expect } from './pw';
import { stagingAdmin } from './lib/accounts';
import {
  addClient,
  agencyCustomer,
  checkSince,
  openAgency,
  recheck,
  removeClient,
  type AgencyCustomer,
} from './lib/agency';
import { freshContext } from './lib/people';
import { mainText } from './lib/pro';
import { step } from './lib/step';

// U-1: the three core agency journeys, AJ1–AJ3 in STEPS.md. Each starts a new Agency trial
// (lib/agency.ts), so each writes and runs only on staging with JOURNEY_ALLOW_WRITES=1 (lib/step.ts reads
// that from STEPS.md). Sites are lab sites only (lib/sites.ts), and every client a step adds is
// removed when the step ends, however it ends. Mail is asserted from its send record, not an inbox.

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const FIRST_CLIENT = 'client-1.lab.crawlmouse.com';
const TEXT_DROP = 'text-drop.lab.crawlmouse.com';
/** The line a Crawlmouse-branded report ends with (lib/v2/copy/report-doc.ts `checkedWith`). */
const CHECKED_WITH = 'Checked with Crawlmouse';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** The next turn of a UTC hour of the given parity, plus a minute, so the lab site has turned. */
function nextHour(parity: 0 | 1, from = Date.now()): number {
  let h = Math.floor(from / HOUR) + 1;
  if (h % 2 !== parity) h += 1;
  return h * HOUR + MINUTE;
}

async function cleanup(who: AgencyCustomer | null, sites: string[]) {
  if (!who) return;
  for (const site of sites) await removeClient(who, site);
}

step('AJ1', 'Add a client site to first report', async ({ context, baseURL }, info) => {
  info.setTimeout(30 * MINUTE);
  let who: AgencyCustomer | null = null;
  const kept: string[] = [];
  try {
    who = await agencyCustomer(context, baseURL!, 71, FIRST_CLIENT);
    const host = `client-${2 + Math.floor(Math.random() * 5)}.lab.crawlmouse.com`;
    const since = Date.now() - MINUTE;
    const site = await addClient(who, host);
    kept.push(site);
    // Listed on Clients at once.
    await expect(who.page.locator('main').getByText(host).first()).toBeVisible();
    const first = await checkSince(site, since, 20 * MINUTE);
    expect(['finished', 'partial'], `the first check of ${host} ended ${first.status}`).toContain(
      first.status,
    );
    // The client's first report, made from its first check on Reports, as a customer makes it.
    const { page } = who;
    const reports = await page.goto(`/reports?site=${site}`);
    expect(reports?.status(), 'Reports answers for the client').toBe(200);
    await page.getByRole('button', { name: /^Make the PDF/ }).click();
    await page.waitForURL(/\/reports(\?|$)/, { timeout: 2 * MINUTE });
    // The report is listed under Reports made, on the client's row.
    const row = page
      .getByRole('table', { name: 'Reports' })
      .getByRole('row')
      .filter({ hasText: host })
      .filter({ hasText: 'PDF audit report' })
      .first();
    await expect(row, 'the client report is listed under Reports made').toBeVisible();
    // Open it: the row's own link, which hands over the stored file.
    const open = row.getByRole('link', { name: /^Download/ }).first();
    await expect(open, 'the client report can be opened from its row').toBeVisible();
    const href = await open.getAttribute('href');
    expect(href, 'the row links to the report').toBeTruthy();
    const file = await page.request.get(new URL(href!, page.url()).toString());
    expect(file.status(), 'the client report opens').toBe(200);
    expect(file.headers()['content-type'] ?? '', 'the client report is the PDF').toContain('pdf');
    const body = await file.body();
    expect(body.subarray(0, 5).toString('latin1'), 'the client report is a PDF file').toBe('%PDF-');
    expect(body.length, 'the client report has content').toBeGreaterThan(1024);
  } finally {
    await cleanup(who, kept);
  }
});

step('AJ2', 'Set up monitoring to alert', async ({ context, baseURL }, info) => {
  // A baseline in an even UTC hour and a re-check in the odd hour after it: up to three hours.
  info.setTimeout(4 * HOUR);
  let who: AgencyCustomer | null = null;
  const kept: string[] = [];
  try {
    who = await agencyCustomer(context, baseURL!, 72, FIRST_CLIENT);
    const since = Date.now() - MINUTE;
    const site = await addClient(who, TEXT_DROP);
    kept.push(site);
    let base = await checkSince(site, since, 20 * MINUTE);

    // Turn the rule on for this client, as the site page's switch does.
    const turned = await who.page.evaluate(
      async (id) =>
        (
          await fetch(`/api/sites/${id}/alert-rules`, {
            method: 'PUT',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ rule: 'text_drop', enabled: true }),
          })
        ).status,
      site,
    );
    expect(turned, 'the text-drop rule is turned on for the client').toBe(200);

    // The baseline must read the guides' text in the HTML: an even UTC hour (fixtures/qa-lab/api/text-drop.mjs).
    const { data: baseRow } = await stagingAdmin()
      .from('checks')
      .select('started_at')
      .eq('id', base.id)
      .single();
    if (Math.floor(Date.parse(baseRow!.started_at as string) / HOUR) % 2 !== 0) {
      const at = nextHour(0);
      await sleep(at - Date.now());
      await recheck(who, site);
      base = await checkSince(site, at, 30 * MINUTE);
    }
    expect(['finished', 'partial'], `the baseline ended ${base.status}`).toContain(base.status);

    // The watched change: the odd hour writes the guides' text with JavaScript.
    const at = nextHour(1);
    await sleep(at - Date.now());
    await recheck(who, site);
    const changed = await checkSince(site, at, 30 * MINUTE);
    expect(['finished', 'partial'], `the re-check ended ${changed.status}`).toContain(
      changed.status,
    );

    // Recorded and sent: the alert's event for this check, by email, with its send's status.
    const admin = stagingAdmin();
    let events: { channel: string; status: string }[] = [];
    const end = Date.now() + 10 * MINUTE;
    while (Date.now() < end) {
      const { data } = await admin
        .from('alert_events')
        .select('channel, status, alert_rules!inner(kind)')
        .eq('check_id', changed.id)
        .eq('alert_rules.kind', 'text_drop');
      events = (data ?? []) as { channel: string; status: string }[];
      if (events.length > 0) break;
      await sleep(30_000);
    }
    expect(events.length, 'the text-drop alert is recorded for the re-check').toBeGreaterThan(0);
    expect(
      events.find((e) => e.channel === 'email')?.status,
      'the alert email is sent (its send record)',
    ).toBe('sent');
    // And it is on the Alerts page.
    await openAgency(who.page, who.agencyName);
    await who.page.goto('/alerts');
    expect(await mainText(who.page), 'the alert is listed on Alerts').toContain(TEXT_DROP);
  } finally {
    await cleanup(who, kept);
  }
});

step('AJ3', 'Branded report to client share', async ({ context, baseURL }, info) => {
  info.setTimeout(45 * MINUTE);
  let who: AgencyCustomer | null = null;
  const kept: string[] = [];
  try {
    who = await agencyCustomer(context, baseURL!, 73, FIRST_CLIENT);
    const host = `client-${2 + Math.floor(Math.random() * 5)}.lab.crawlmouse.com`;
    const since = Date.now() - MINUTE;
    const site = await addClient(who, host);
    kept.push(site);
    await checkSince(site, since, 20 * MINUTE);
    // A client report compares two checks: the first, then a re-check.
    const again = Date.now() - 1000;
    await recheck(who, site);
    await checkSince(site, again, 20 * MINUTE);

    const { page } = who;
    await page.goto(`/reports?site=${site}`);
    const made = page.waitForResponse(
      (r) => r.request().method() === 'POST' && r.url().includes('/api/reports'),
    );
    await page.getByRole('button', { name: 'Compare these two' }).click();
    expect((await made).status(), 'the client report is made').toBeLessThan(400);
    await page.waitForLoadState('networkidle');
    await page.goto('/reports');
    await page
      .getByRole('button', { name: /^Make share link/ })
      .first()
      .click();
    const shown = page.locator('code', { hasText: '/s/' }).first();
    await expect(shown, 'the share link is shown').toBeVisible();
    const share = new URL((await shown.textContent())!.trim()).pathname;

    // Opened signed out: the agency's brand, and no Crawlmouse line.
    const visitor = await freshContext(context, baseURL!);
    try {
      const outsider = await visitor.newPage();
      const opened = await outsider.goto(share);
      expect(opened?.status(), 'the share link opens signed out').toBe(200);
      await expect(outsider.getByRole('heading', { level: 1 })).toBeVisible();
      const text = await outsider.locator('body').innerText();
      // K-001 (STEPS.md): on main the report ends with the product's line and does not show the
      // agency's name. Each assertion names K-001 only for that symptom.
      expect(
        text,
        'K-001: an Agency report still carries the "Checked with Crawlmouse" line',
      ).not.toContain(CHECKED_WITH);
      expect(text, 'K-001: the report does not carry the agency’s name').toContain(who.agencyName);
    } finally {
      await visitor.close();
    }
  } finally {
    await cleanup(who, kept);
  }
});
