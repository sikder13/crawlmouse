import { expect, test, type Page } from '@playwright/test';

// Log in in a real browser (tests/e2e/login.config.ts): /login is v2's screen under the production
// flags, its form posts JSON to /api/auth/magic-link (answered here by `page.route`), and each
// answer is drawn as its state. Copy is matched as the design writes it.

const H1 = 'Log in with a link we email you.';

interface Posted {
  body: Record<string, unknown>;
}

/** Answer the sign-in request with `status` and `json`, and keep what the page sent. */
async function answer(page: Page, status: number, json: unknown): Promise<Posted> {
  const seen: Posted = { body: {} };
  await page.route('**/api/auth/magic-link', async (route) => {
    seen.body = route.request().postDataJSON() as Record<string, unknown>;
    await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(json) });
  });
  return seen;
}

async function send(page: Page, email: string) {
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Send my sign-in link' }).click();
}

test('/login is v2’s Log in, with §13’s robots and canonical', async ({ page }) => {
  const res = await page.goto('/login');
  expect(res?.status()).toBe(200);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(H1);
  await expect(page).toHaveTitle(/Sign in/);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex, follow');
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', /\/login$/);
  await expect(page.locator('[data-v1-content]')).toHaveCount(0);
});

test('a sent link moves on to Check your email; the page asked for rides along', async ({
  page,
}) => {
  const seen = await answer(page, 200, { ok: true });
  await page.goto('/login?next=%2Falerts');
  await expect(page.getByText('Log in to open that page.')).toBeVisible();
  await send(page, 'ann@example.com');
  await page.waitForURL('**/check-email?kind=signin');
  expect(seen.body).toMatchObject({ email: 'ann@example.com', next: '/alerts' });
  expect(Object.keys(seen.body).sort()).toEqual(['email', 'next', 'tz']);
  const pending = await page.evaluate(() => sessionStorage.getItem('cm_door_pending'));
  expect(JSON.parse(pending ?? 'null')).toMatchObject({
    email: 'ann@example.com',
    next: '/alerts',
  });
});

test('another origin in next is not a next', async ({ page }) => {
  const seen = await answer(page, 200, { ok: true });
  await page.goto('/login?next=%2F%2Fevil.example%2F');
  await expect(page.getByText('Log in to open that page.')).toHaveCount(0);
  await send(page, 'ann@example.com');
  await page.waitForURL('**/check-email?kind=signin');
  expect('next' in seen.body).toBe(false);
});

test('each refusal is drawn, and the form can be sent again', async ({ page }) => {
  await page.goto('/login');
  // The form's own alert: Next's route announcer is a second role=alert on every page.
  const alert = page.getByRole('form', { name: 'Log in' }).getByRole('alert');

  await answer(page, 400, { code: 'invalid_email' });
  await send(page, 'ann@example');
  await expect(alert).toHaveText(
    'That does not look like an email address. Check for a missing @ or a typo.',
  );
  await expect(page.getByLabel('Email')).toHaveAttribute('aria-invalid', 'true');

  await page.unrouteAll();
  await answer(page, 429, { code: 'rate_limited' });
  await send(page, 'ann@example.com');
  await expect(alert).toContainText('Too many sign-in links for this address or network.');

  await page.unrouteAll();
  await answer(page, 500, { code: 'send_failed' });
  await send(page, 'ann@example.com');
  await expect(alert).toContainText('The link could not be sent.');
  await expect(page.getByRole('button', { name: 'Try again' })).toBeEnabled();
});

test('logging out lands on Log in, which says so', async ({ page, baseURL }) => {
  await page.goto('/login');
  // The form a signed-in page posts; signed out, the route still clears and redirects.
  await page.evaluate(() => {
    const f = document.createElement('form');
    f.method = 'post';
    f.action = '/api/auth/logout';
    document.body.appendChild(f);
    f.submit();
  });
  await page.waitForURL(`${baseURL}/login?signed_out=1`);
  await expect(
    page.getByRole('status').filter({ hasText: 'You are logged out on this browser.' }),
  ).toBeVisible();
});

test('Make an account goes to Sign-up; Email support is a mail link', async ({ page }) => {
  await page.goto('/login');
  await expect(page.getByRole('link', { name: 'Email support' })).toHaveAttribute(
    'href',
    'mailto:support@crawlmouse.com',
  );
  await page.getByRole('main').getByRole('link', { name: 'Make an account' }).click();
  await page.waitForURL('**/signup');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
});
