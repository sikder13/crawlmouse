import { expect, test, type Locator, type Page } from '@playwright/test';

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

/** Whether `lower` starts at or below the bottom of `upper` on the page. */
async function below(upper: Locator, lower: Locator): Promise<boolean> {
  const a = (await upper.boundingBox())!;
  const b = (await lower.boundingBox())!;
  return b.y >= a.y + a.height - 0.5;
}

/** Computed style values of the first element `locator` matches. */
async function style(locator: Locator, props: readonly string[]): Promise<Record<string, string>> {
  return locator
    .first()
    .evaluate(
      (el, ps) => Object.fromEntries(ps.map((p) => [p, getComputedStyle(el).getPropertyValue(p)])),
      props,
    );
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

test('each refusal is drawn where the design puts it, and the form can be sent again', async ({
  page,
}) => {
  await page.goto('/login');
  // The form's own alerts (Next's route announcer is a second role=alert on every page): the field's
  // error under the field, and a refusal of the send above the button.
  const form = page.getByRole('form', { name: 'Log in' });
  const alert = (text: string | RegExp) => form.getByRole('alert').filter({ hasText: text });
  const button = form.getByRole('button', { name: /Send my sign-in link|Try again/ });

  await answer(page, 400, { code: 'invalid_email' });
  await send(page, 'ann@example');
  const fieldError = alert(
    'That does not look like an email address. Check for a missing @ or a typo.',
  );
  await expect(fieldError).toBeVisible();
  await expect(page.getByLabel('Email')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByLabel('Email')).toHaveAttribute(
    'aria-describedby',
    (await fieldError.getAttribute('id'))!,
  );
  expect(await below(page.getByLabel('Email'), fieldError)).toBe(true);
  expect(await below(fieldError, button)).toBe(true);

  await page.unrouteAll();
  await answer(page, 429, { code: 'rate_limited' });
  await send(page, 'ann@example.com');
  const limited = alert('Too many sign-in links in the last hour.');
  await expect(limited).toBeVisible();
  await expect(limited.locator('b')).toHaveText('Too many sign-in links in the last hour.');
  expect(await below(page.getByLabel('Email'), limited)).toBe(true);
  expect(await below(limited, button)).toBe(true);
  await expect(fieldError).toHaveCount(0);

  await page.unrouteAll();
  await answer(page, 500, { code: 'send_failed' });
  await send(page, 'ann@example.com');
  await expect(alert('The link could not be sent.')).toBeVisible();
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

test.describe('D2’s values on Log in (v2-auth.html, measured there at 1280 and 390, light)', () => {
  // Written out as the browser reports them, not read from our tokens: a token that drifted would
  // otherwise agree with itself.
  const wide = (page: Page) => page.viewportSize()!.width >= 1280;

  // Issue #426: no capitals (rule 10), and no tracking that was there only for them.
  test('the kicker is Plex Mono, in its authored case, 12px at 500 with no tracking', async ({
    page,
  }) => {
    await page.goto('/login');
    const kicker = page.getByRole('main').getByText('Step 1 of 3', { exact: true });
    const s = await style(kicker, [
      'font-family',
      'text-transform',
      'font-size',
      'font-weight',
      'letter-spacing',
      'line-height',
    ]);
    expect(s['font-family']).toMatch(/Plex.?Mono/i);
    expect(s).toMatchObject({
      'text-transform': 'none',
      'font-size': '12px',
      'font-weight': '500',
      'letter-spacing': 'normal',
      'line-height': '15.6px',
    });
  });

  test('the heading and lede: D2’s leading and tracking, the lede at 16.5px', async ({ page }) => {
    await page.goto('/login');
    const h1 = await style(page.locator('main h1'), ['line-height', 'letter-spacing', 'font-size']);
    expect(h1).toEqual(
      wide(page)
        ? { 'font-size': '26px', 'line-height': '32.5px', 'letter-spacing': '-0.26px' }
        : { 'font-size': '22px', 'line-height': '27.5px', 'letter-spacing': '-0.22px' },
    );
    const lede = page.getByText(/^No password\. The link works once/);
    expect(await style(lede, ['font-size', 'line-height'])).toEqual({
      'font-size': '16.5px',
      'line-height': '25.575px',
    });
  });

  test('the two links are link blue at 500, offset 2px; 44px tall on a phone', async ({ page }) => {
    await page.goto('/login');
    for (const name of ['Make an account', 'Email support']) {
      const link = page.getByRole('main').getByRole('link', { name });
      const s = await style(link, [
        'color',
        'font-size',
        'font-weight',
        'text-underline-offset',
        'text-decoration-line',
        'min-height',
      ]);
      expect(s).toMatchObject({
        color: 'rgb(23, 87, 184)',
        'font-size': '14.5px',
        'font-weight': '500',
        'text-underline-offset': '2px',
        'text-decoration-line': 'underline',
        'min-height': wide(page) ? '0px' : '44px',
      });
    }
  });

  test('the field and the button fill the 560px column; on a phone, the content column', async ({
    page,
  }) => {
    await page.goto('/login');
    // On a phone the column is the page's content box: a0's phone gutter is 20px (`--v2-gutter-phone`),
    // shell-wide, where D2's frame uses 16px; the column itself follows it, as the heading does.
    const want = wide(page) ? 560 : (await page.locator('main h1').boundingBox())!.width;
    if (!wide(page)) expect(want).toBe(page.viewportSize()!.width - 2 * 20);
    for (const el of [
      page.getByLabel('Email'),
      page.getByRole('button', { name: 'Send my sign-in link' }),
    ])
      expect((await el.boundingBox())!.width).toBe(want);
  });

  test('a note above the form: fg text at 14.5px, its mark 12px from the words', async ({
    page,
  }) => {
    await page.goto('/login?signed_out=1');
    const note = page
      .getByRole('status')
      .filter({ hasText: 'You are logged out on this browser.' });
    expect(await style(note, ['color', 'font-size', 'line-height', 'column-gap'])).toEqual({
      color: 'rgb(14, 26, 47)',
      'font-size': '14.5px',
      'line-height': '21.75px',
      'column-gap': '12px',
    });
    // One line at 1280: D2's mark box is a line tall and 2px down, so the note is 49.75px.
    if (wide(page)) expect((await note.boundingBox())!.height).toBe(49.75);
  });

  test('the field is D2’s auth field, Plex Sans on the page, and the button its wide one', async ({
    page,
  }) => {
    await page.goto('/login');
    const field = await style(page.getByLabel('Email'), [
      'font-family',
      'font-size',
      'background-color',
      'padding-left',
      'padding-right',
    ]);
    expect(field['font-family']).toMatch(/^"?IBM Plex Sans"?,/);
    expect(field).toMatchObject({
      'font-size': '16px',
      'background-color': 'rgb(242, 245, 250)',
      'padding-left': '12px',
      'padding-right': '12px',
    });
    const button = page.getByRole('button', { name: 'Send my sign-in link' });
    expect(await style(button, ['font-size', 'line-height', 'height'])).toEqual({
      'font-size': '16px',
      'line-height': '19.2px',
      height: '48px',
    });
  });

  test('while the link is sent the button stays orange, with a turning mark and progress', async ({
    page,
  }) => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route('**/api/auth/magic-link', async (route) => {
      await held;
      await route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' });
    });
    await page.goto('/login');
    await send(page, 'ann@example.com');
    const button = page.getByRole('button', { name: 'Sending…' });
    await expect(button).toBeDisabled();
    expect(await style(button, ['color', 'background-color', 'cursor'])).toEqual({
      color: 'rgb(26, 16, 8)',
      'background-color': 'rgb(240, 96, 42)',
      cursor: 'progress',
    });
    const mark = button.locator('span[aria-hidden="true"]');
    expect(await style(mark, ['width', 'height', 'border-top-width', 'border-radius'])).toEqual({
      width: '14px',
      height: '14px',
      'border-top-width': '2px',
      'border-radius': '50%',
    });
    release();
  });

  test('an address that is not one: the 1px red ring, and the error at 500 with its mark', async ({
    page,
  }) => {
    await answer(page, 400, { code: 'invalid_email' });
    await page.goto('/login');
    await send(page, 'ann@example');
    const field = page.getByLabel('Email');
    await expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(await style(field, ['box-shadow'])).toEqual({
      'box-shadow': 'rgb(173, 31, 48) 0px 0px 0px 1px',
    });
    const error = page
      .getByRole('form', { name: 'Log in' })
      .getByRole('alert')
      .filter({ hasText: 'That does not look like an email address.' });
    expect(await style(error, ['font-size', 'font-weight', 'column-gap', 'color'])).toEqual({
      'font-size': '13px',
      'font-weight': '500',
      'column-gap': '6px',
      color: 'rgb(173, 31, 48)',
    });
  });
});
