import { expect, test, type Page } from '@playwright/test';

// The sign-in landing and Check email's resend in a real browser (tests/e2e/door-landing.config.ts),
// on `next start` of a production-flag build. The two server answers the pages act on are given
// here by `page.route`: POST /login/verify (what the sign-in decided) and POST /api/auth/magic-link
// (the resend), so no link is spent, no mail is sent and no database is read. Copy is matched as the
// design writes it. Named `.e2e.ts` so the default config's `*.spec.ts` match does not pick it up.

const ENDS = '2026-12-22T15:00:00.000Z'; // a Tuesday; 10:00 in New York
const ZONE = 'America/New_York';

/** Answer the Continue post with `said` (and the rest of the signed-in answer). */
async function signedIn(page: Page, next: string, said?: unknown) {
  await page.route('**/login/verify', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        next,
        events: [],
        email: 'ann@example.com',
        ...(said === undefined ? {} : { said }),
      }),
    });
  });
  // The dashboard needs a session this browser does not have; only the navigation matters here.
  await page.route('**/dashboard**', (route) =>
    route.fulfill({ status: 200, contentType: 'text/html', body: '<p>dashboard</p>' }),
  );
  await page.goto('/login/verify/continue');
  await page.getByRole('button', { name: 'Continue' }).click();
}

const lines = (page: Page) => page.locator('[data-landed-line]');

test('a trial that started: 14 days of Pro, the end date and time, the first check', async ({
  page,
}) => {
  await signedIn(page, '/dashboard', {
    trial: { started: true, endsAt: ENDS, zone: ZONE },
    site: { host: 'example.com', added: true, checkStarted: true },
  });
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'Your account is ready, with 14 days of Pro.',
  );
  // The pill: a screen reader hears its state word first (StatusPill, pill-states.ts).
  await expect(page.getByText('OK: Pro until Tue 22 Dec 2026', { exact: true })).toBeVisible();
  await expect(lines(page)).toHaveText([
    /^Pro runs until Tue 22 Dec 2026, 10:00 \S+, with no card; we email you three days before it ends\.$/,
    'The first check of example.com has started.',
  ]);
  await page.getByRole('button', { name: 'Go to Sites' }).click();
  await page.waitForURL('**/dashboard');
});

test('a trial refused: on Free, with Free’s terms and no cause named', async ({ page }) => {
  await signedIn(page, '/dashboard', {
    trial: { started: false },
    site: { host: 'example.com', added: true, checkStarted: false },
  });
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'Your account is ready, on Free.',
  );
  await expect(lines(page)).toHaveText([
    'This address, device or network has had a Pro trial before, so this account starts on Free: 1 site, monthly checks, 3 fixes per check.',
  ]);
  await expect(page.getByText(/has started/)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Go to Sites' })).toBeVisible();
});

test('a site not added: says so, names the limit, checks nothing', async ({ page }) => {
  await signedIn(page, '/dashboard?notice=upgrade_required', {
    site: { host: 'b.example', added: false, limit: 1, tier: 'free' },
  });
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'You are signed in. The site was not added.',
  );
  await expect(page.getByText('Warning: site not added', { exact: true })).toBeVisible();
  await expect(lines(page).first()).toHaveText(
    'Your plan’s one site is already in use, so b.example was not added and nothing was checked.',
  );
  await page.getByRole('button', { name: 'Go to Sites' }).click();
  await page.waitForURL('**/dashboard?notice=upgrade_required');
});

test('nothing decided: the plain signed-in page, Continue to where the link pointed', async ({
  page,
}) => {
  await signedIn(page, '/sites/a.example');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('You’re signed in.');
  await expect(lines(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Go to Sites' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Continue' })).toBeVisible();
});

test('Check email: a resend says Sending…, then the time it went', async ({ page }) => {
  await page.clock.install();
  await page.addInitScript(() =>
    sessionStorage.setItem(
      'cm_door_pending',
      JSON.stringify({ email: 'ann@example.com', tz: 'America/New_York' }),
    ),
  );
  let release: () => void = () => {};
  const held = new Promise<void>((r) => (release = r));
  let posted = 0;
  await page.route('**/api/auth/magic-link', async (route) => {
    posted += 1;
    await held;
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' });
  });
  await page.goto('/check-email?kind=signin');
  const again = page.getByRole('button', { name: 'Send the link again' });
  await expect(again).toBeDisabled();
  await page.clock.fastForward('01:01');
  await expect(again).toBeEnabled();
  await again.click();
  await expect(page.getByRole('button', { name: 'Sending…' })).toBeDisabled();
  release();
  await expect(
    page.getByText(
      /^Sent again at \d{2}:\d{2} \S+\. The earlier link no longer works; use the newest email\.$/,
    ),
  ).toBeVisible();
  expect(posted).toBe(1);
});
