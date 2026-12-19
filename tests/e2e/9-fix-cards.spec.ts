import { expect, test, type Locator, type Page } from './pw';
import { control, qa, signIn, sql } from './walk';
import { TICKET_COPY } from '../../apps/web/lib/v2/copy/ticket';

/**
 * Issue #487 (S-10, S-14): the cards a kept audit's fix page mounts, in a real browser on the
 * production build against the stand-in. The v2 preview fix screens pass no ticket and no proof, so
 * these are the only screenshots of the mounted TicketCard (`[data-v2-fix-ticket]`), Retest card
 * (`[data-v2-fix-retest]`) and FixProofCard (`[data-v2-fix-proof-card]`).
 *
 * Pro (`qa+pro`): its nahltech.com check is finished from the recording; on a fix with a ticket the
 * ticket and the Retest card are drawn at 390 and 1280 px, light and dark, "Copy as Markdown" and
 * Retest are clicked, and the orphan fix is retested too. The re-check is finished from the
 * recording's second crawl, in which the homepage links the planted orphan (harness/checks.ts): the
 * orphan fix's card reads resolved, and the other's reads not fixed yet (it was reopened).
 * Free (`qa+free`): two of its fixes are given a proof, so the later one is past Free's one proof
 * per site and its card is the locked one.
 *
 * PostHog (its hosts and the same-origin `/ingest` proxy) and Sentry are aborted for every page.
 * The times on a proof card change with every run, so they are masked in its screenshots.
 *
 * Run by `bash tests/e2e/run.sh 9-fix`; a missing baseline is drawn with
 * `bash tests/e2e/run.sh 9-fix --update-snapshots=missing`.
 */

const WIDTHS = [390, 1280] as const;
const HEIGHT = { 390: 844, 1280: 900 } as const;
const SCHEMES = ['light', 'dark'] as const;
/** The canvas of each theme (rule 1), so a dark screenshot is known to be drawn dark. */
const CANVAS = { light: 'rgb(242, 245, 250)', dark: 'rgb(11, 19, 34)' } as const;

const STARTED_OR_JOINED =
  /Retest started\. The re-check is queued|A re-check of this site is already queued/;

type FixRow = { id: string; type: string; number: number };

/** Abort PostHog and Sentry, wherever the page would send to them; returns what was aborted. */
async function blockThirdParties(page: Page): Promise<string[]> {
  const blocked: string[] = [];
  await page.context().route(
    (url) =>
      url.pathname.startsWith('/ingest') ||
      /(^|\.)posthog\.com$/.test(url.hostname) ||
      /(^|\.)sentry\.io$/.test(url.hostname) ||
      /(^|\.)sentry-cdn\.com$/.test(url.hostname),
    (route) => {
      blocked.push(route.request().url());
      return route.abort('blockedbyclient');
    },
  );
  return blocked;
}

async function siteOf(key: string, host: string): Promise<string> {
  const [site] = await sql<{ id: string }>(
    `select s.id from public.sites s join public.qa_accounts q on q.account_id = s.account_id
      where q.qa_key = $1 and s.host = $2 and s.removed_at is null`,
    [key, host],
  );
  expect(site, `${key} keeps ${host}`).toBeTruthy();
  return site!.id;
}

/** Finishes the site's queued checks; the latest finished one. */
async function latestCheck(siteId: string): Promise<{ id: string; finished_at: string }> {
  for (;;) {
    const [queued] = await sql<{ n: number }>(
      `select count(*)::int n from public.checks where site_id = $1 and status = 'queued'`,
      [siteId],
    );
    if (!queued?.n) break;
    await control('finish', { siteId });
  }
  const [check] = await sql<{ id: string; finished_at: string }>(
    `select id, finished_at::text from public.checks
      where site_id = $1 and finished_at is not null order by finished_at desc limit 1`,
    [siteId],
  );
  expect(check, 'the site has a finished check').toBeTruthy();
  return check!;
}

const fixesOf = (siteId: string) =>
  sql<FixRow>(`select id, type, number from public.site_fixes where site_id = $1 order by number`, [
    siteId,
  ]);

async function open(page: Page, checkId: string, fixId: string): Promise<void> {
  await page.goto(`/audit/${checkId}/fix/${fixId}`);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
}

/** Each width and theme in turn, the page's canvas checked against the theme before `draw`. */
async function eachLook(
  page: Page,
  draw: (width: number, scheme: (typeof SCHEMES)[number]) => Promise<void>,
): Promise<void> {
  for (const width of WIDTHS) {
    for (const scheme of SCHEMES) {
      await page.setViewportSize({ width, height: HEIGHT[width] });
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
      await expect
        .poll(() => page.evaluate(() => getComputedStyle(document.body).backgroundColor))
        .toBe(CANVAS[scheme]);
      await page.evaluate(() => document.fonts.ready);
      await draw(width, scheme);
    }
  }
}

/** A proof card's screenshot, its times (the before and after lines, the outcome line) masked. */
async function shootProof(card: Locator, name: string): Promise<void> {
  await card.scrollIntoViewIfNeeded();
  await expect(card).toHaveScreenshot(name, {
    mask: [card.locator('dd'), card.locator('[role="status"]')],
  });
}

test.describe.configure({ mode: 'serial' });

test('Pro: the ticket and Retest cards, Copy as Markdown, Retest, then resolved and reopened proofs', async ({
  page,
  context,
  baseURL,
}) => {
  const blocked = await blockThirdParties(page);
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], {
    origin: new URL(baseURL!).origin,
  });
  await signIn(context, qa('pro'));
  const siteId = await siteOf('pro', 'nahltech.com');
  const first = await latestCheck(siteId);
  const fixes = await fixesOf(siteId);
  const orphan = fixes.find((f) => f.type === 'orphan_pages');
  expect(orphan, 'the recording plants an orphan').toBeTruthy();

  // The first other fix whose page mounts a ticket: the one marked and then reopened.
  let other: FixRow | null = null;
  for (const f of fixes.filter((f) => f.id !== orphan!.id)) {
    await open(page, first.id, f.id);
    if ((await page.locator('[data-v2-fix-ticket]').count()) > 0) {
      other = f;
      break;
    }
  }
  expect(other, 'a fix of the check mounts the ticket card').not.toBeNull();

  const ticket = page.locator('[data-v2-fix-ticket]');
  const retestCard = page.locator('[data-v2-fix-retest]');
  await expect(retestCard).toBeVisible();
  await eachLook(page, async (width, scheme) => {
    await ticket.scrollIntoViewIfNeeded();
    await expect(ticket).toHaveScreenshot(`fix-ticket-${width}-${scheme}.png`);
    await retestCard.scrollIntoViewIfNeeded();
    await expect(retestCard).toHaveScreenshot(`fix-retest-${width}-${scheme}.png`);
  });

  // Copy as Markdown: the copied state, and the Markdown on the clipboard.
  await page.setViewportSize({ width: 1280, height: HEIGHT[1280] });
  await ticket.getByRole('button', { name: TICKET_COPY.actions.copy }).click();
  await expect(ticket.getByRole('status')).toHaveText(TICKET_COPY.actions.copied);
  expect((await page.evaluate(() => navigator.clipboard.readText())).length).toBeGreaterThan(0);

  // Retest on the reopened-to-be fix: its started line, and the button gone.
  await retestCard.getByRole('button', { name: 'Retest' }).click();
  await expect(retestCard.getByRole('status')).toHaveText(STARTED_OR_JOINED);
  await expect(retestCard.getByRole('button', { name: 'Retest' })).toHaveCount(0);

  // Retest on the orphan fix: it starts or joins the re-check the first queued.
  await open(page, first.id, orphan!.id);
  await page.locator('[data-v2-fix-retest]').getByRole('button', { name: 'Retest' }).click();
  await expect(page.locator('[data-v2-fix-retest]').getByRole('status')).toHaveText(
    STARTED_OR_JOINED,
  );

  // The re-check answers both.
  const [queued] = await sql<{ n: number }>(
    `select count(*)::int n from public.checks where site_id = $1 and status = 'queued'`,
    [siteId],
  );
  expect(queued?.n).toBe(1);
  const recheck = await control<{ checkId: string }>('finish', { siteId });

  const proof = page.locator('[data-v2-fix-proof-card]');
  await open(page, recheck.checkId, orphan!.id);
  await expect(proof).toHaveAttribute('data-v2-proof-outcome', 'resolved');
  await expect(proof.getByRole('status')).toHaveText(/^Resolved: the re-check of /);
  await eachLook(page, (width, scheme) =>
    shootProof(proof, `fix-proof-resolved-${width}-${scheme}.png`),
  );

  await open(page, recheck.checkId, other!.id);
  await expect(proof).toHaveAttribute('data-v2-proof-outcome', 'failed');
  await expect(proof.getByRole('status')).toHaveText(
    /^Not fixed yet: the re-check of .* found it again\.$/,
  );
  await eachLook(page, (width, scheme) =>
    shootProof(proof, `fix-proof-reopened-${width}-${scheme}.png`),
  );

  // How many requests to PostHog or Sentry were aborted, recorded in the report.
  test.info().annotations.push({ type: 'blocked', description: String(blocked.length) });
});

test('Free: a proof past the site’s one is the locked card', async ({ page, context }) => {
  await blockThirdParties(page);
  await signIn(context, qa('free'));
  const siteId = await siteOf('free', 'nahltech.com');
  const shown = await latestCheck(siteId);
  // The site's proven fixes by the check shown, in the order they were proven (provenAt's order).
  const proven = () =>
    sql<{ id: string }>(
      `select f.id from public.site_fixes f
         join lateral (select e.kind, e.at from public.fix_events e
                        where e.fix_id = f.id and e.kind in ('verified', 'reopened') and e.at <= $2::timestamptz
                        order by e.at desc limit 1) l on true
        where f.site_id = $1 and l.kind = 'verified' order by l.at, f.number`,
      [siteId, shown.finished_at],
    );
  // Fixes with no event yet are given a mark and a proof by the check shown until the site holds
  // two proofs, whether or not journey 2's re-check proved one: the second is past Free's one, and
  // its card is the locked one, with the same counts either way.
  const need = 2 - (await proven()).length;
  expect(need, 'at most two proofs before this test').toBeGreaterThanOrEqual(0);
  const fresh = await sql<FixRow>(
    `select f.id, f.type, f.number from public.site_fixes f
      where f.site_id = $1 and not exists (select 1 from public.fix_events e where e.fix_id = f.id)
      order by f.number limit $2`,
    [siteId, need],
  );
  expect(fresh).toHaveLength(need);
  for (const [i, f] of fresh.entries()) {
    const seconds = 90 - i * 30;
    await sql(
      `insert into public.fix_events (fix_id, at, kind, check_id) values
         ($1, $2::timestamptz - make_interval(secs => $3::int + 10), 'marked_done', null),
         ($1, $2::timestamptz - make_interval(secs => $3::int), 'verified', $4)`,
      [f.id, shown.finished_at, seconds, shown.id],
    );
  }
  const order = await proven();
  expect(order).toHaveLength(2);

  const proof = page.locator('[data-v2-fix-proof-card]');
  await open(page, shown.id, order[1]!.id);
  await expect(proof).toHaveAttribute('data-v2-proof-outcome', 'resolved');
  await expect(
    proof.getByText(
      'Free shows 1 proof per site, and this site has 2 proven fixes. Upgrade to Pro to see every proof.',
    ),
  ).toBeVisible();
  await expect(proof.getByRole('link', { name: 'See plans' })).toBeVisible();
  await eachLook(page, (width, scheme) =>
    shootProof(proof, `fix-proof-locked-${width}-${scheme}.png`),
  );
});
