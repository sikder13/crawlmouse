import { test, expect, type ConsoleMessage, type Page } from './pw';
import { openPreview, ownsPath } from './pages';
import { checkHost } from '../../apps/web/lib/v2/hostname';

/**
 * Issue #426 (PR #484): the controls on the screens this change restyles, clicked in a real browser
 * at 1280 and 390 px, light and dark.
 *
 * - Log in (`/v2-preview/screens/login`, the LoginScreen `/login` serves with V2_CHECKS_PUBLIC on;
 *   `next dev` here runs without it, so `/login` itself serves v1): the kicker in sentence case, a
 *   bad address refused with a visible message, and the two links' targets.
 * - For agencies (`/v2-preview/screens/agencies`): the trial button's target and the prospect form.
 *
 * The error preview (`/v2-preview/screens/error`) draws the support ErrorScreen, not
 * `app/global-error.tsx`, so it is not clicked here.
 *
 * Every request off this server is aborted, and so is PostHog's same-origin proxy (`/ingest`),
 * as in kept-controls.spec.ts. Each page must log no console error, throw no uncaught error and
 * not scroll sideways. The only console errors let through are the browser's own lines for the
 * requests aborted here and the ones a test names.
 */

const WIDTHS = [1280, 390] as const;
const HEIGHT = { 1280: 900, 390: 844 } as const;
const SCHEMES = ['light', 'dark'] as const;

const LOGIN = '/v2-preview/screens/login';
const LOGIN_BAD_EMAIL = '/v2-preview/screens/login/bad-email';
const AGENCIES = '/v2-preview/screens/agencies';

/** Log in's words (components/v2/screens/login/login-copy.ts). */
const LOGIN_WORDS = {
  kicker: 'Step 1 of 3',
  submit: 'Send my sign-in link',
  invalidEmail: 'That does not look like an email address. Check for a missing @ or a typo.',
  verifying: 'One check that you are a person, then the link is sent.',
  verification: 'The check that you are a person did not pass. Try again.',
  makeAccount: 'Make an account',
  emailSupport: 'Email support',
};
const SIGNUP_HREF = '/signup';
const SUPPORT_MAILTO = 'mailto:support@crawlmouse.com';

/** For agencies' words (lib/v2/copy/agencies.ts) and the trial's address (lib/v2/view/agencies.ts). */
const AGENCIES_WORDS = {
  trial: 'Start a 14-day trial',
  form: 'Audit a prospect’s site',
  start: 'Start the audit',
  previewSent: (host: string) =>
    `Preview only: nothing was sent. The audit of ${host} would start here.`,
};
const AGENCY_TRIAL_HREF = '/agency-trial';

/** What a page logged that it should not have, and the off-site requests that were aborted. */
type Watch = { errors: string[]; blocked: Set<string> };

/**
 * Abort every request a third party would get, and collect console errors and uncaught errors.
 * `allowed` names console errors a test expects, such as the browser's line for a 400 answer.
 */
async function watchPage(
  page: Page,
  baseURL: string | undefined,
  allowed: (m: ConsoleMessage) => boolean = () => false,
): Promise<Watch> {
  if (!baseURL) throw new Error('the harness sets baseURL (playwright.config.ts)');
  const origin = new URL(baseURL).origin;
  const watch: Watch = { errors: [], blocked: new Set() };
  await page.context().route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.origin === origin && !url.pathname.startsWith('/ingest')) return route.continue();
    watch.blocked.add(url.href);
    return route.abort('blockedbyclient');
  });
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const at = m.location().url;
    if (m.text().includes('ERR_BLOCKED_BY_CLIENT') && watch.blocked.has(at)) return;
    if (allowed(m)) return;
    watch.errors.push(`${m.text()} (${at})`);
  });
  page.on('pageerror', (e) => watch.errors.push(`uncaught: ${e.message}`));
  return watch;
}

/** The page is no wider than the viewport: nothing makes it scroll sideways. */
async function expectNoSidewaysScroll(page: Page) {
  const { scroll, viewport } = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    viewport: window.innerWidth,
  }));
  expect(scroll, `scrollWidth ${scroll} is within the ${viewport}px viewport`).toBeLessThanOrEqual(
    viewport,
  );
}

/** A same-origin page the click lands on, answered here so the test does not wait on another route. */
async function answerTarget(page: Page, path: string) {
  await page.route(`**${path}`, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: `<!doctype html><title>${path}</title><p>${path}</p>`,
    }),
  );
}

/**
 * Record the address of each mailto link the reader activates, and keep the browser from handing
 * it to a mail client outside the page: the click is the reader's, only the hand-off is stopped.
 */
async function catchMailto(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __mailto: string[] };
    w.__mailto = [];
    document.addEventListener(
      'click',
      (e) => {
        const a = (e.target as Element | null)?.closest?.('a[href^="mailto:"]');
        if (!a) return;
        w.__mailto.push(a.getAttribute('href') ?? '');
        e.preventDefault();
      },
      true,
    );
  });
  return () => page.evaluate(() => (window as unknown as { __mailto: string[] }).__mailto);
}

for (const width of WIDTHS) {
  for (const colorScheme of SCHEMES) {
    test.describe(`rule-break controls ${width}px ${colorScheme}`, () => {
      test.use({ viewport: { width, height: HEIGHT[width] }, colorScheme });

      if (ownsPath(LOGIN)) {
        test('Log in: the kicker is in sentence case', async ({ page, baseURL }) => {
          const watch = await watchPage(page, baseURL);
          await openPreview(page, LOGIN);

          const kicker = page.getByText(LOGIN_WORDS.kicker, { exact: true });
          await expect(kicker).toHaveCount(1);
          await expect(kicker).toBeVisible();
          // innerText is the text as drawn, after text-transform.
          await expect(kicker).toHaveText(LOGIN_WORDS.kicker, { useInnerText: true });
          await expect(kicker).not.toHaveText(LOGIN_WORDS.kicker.toUpperCase(), {
            useInnerText: true,
          });
          await expect(kicker).toHaveCSS('text-transform', 'none');

          await expectNoSidewaysScroll(page);
          expect(watch.errors).toEqual([]);
        });

        test('Log in: a bad address is refused with a visible message and the field marked invalid', async ({
          page,
          baseURL,
        }) => {
          // The route's answer to a bad address is a 400, which the browser logs as a failed load.
          const watch = await watchPage(
            page,
            baseURL,
            (m) =>
              m.location().url.endsWith('/api/auth/magic-link') &&
              m.text().includes('status of 400'),
          );
          await openPreview(page, LOGIN);
          const form = page.getByRole('form', { name: 'Log in' });
          const field = form.getByRole('textbox', { name: 'Email' });

          const asked = page.waitForRequest('**/api/auth/magic-link', { timeout: 60_000 }).then(
            () => 'sent' as const,
            () => 'none' as const,
          );
          await field.click();
          await field.pressSequentially('not-an-email');
          await form.getByRole('button', { name: LOGIN_WORDS.submit }).click();

          // With a Turnstile site key the form waits for the widget, which loads from Cloudflare and is
          // blocked here: the address never reaches the route. Then the bad-email preview is opened,
          // which draws the same refusal, and the test says so.
          const person = form
            .getByText(LOGIN_WORDS.verifying)
            .or(form.getByText(LOGIN_WORDS.verification))
            .first()
            .waitFor({ state: 'visible', timeout: 60_000 })
            .then(
              () => 'person-check' as const,
              () => 'none' as const,
            );
          const first = await Promise.race([asked, person]);
          let shown = form;
          if (first === 'person-check') {
            test.info().annotations.push({
              type: 'login refusal',
              description: `the person check holds the send; asserted on ${LOGIN_BAD_EMAIL}`,
            });
            await openPreview(page, LOGIN_BAD_EMAIL);
            shown = page.getByRole('form', { name: 'Log in' });
          } else {
            expect(first).toBe('sent');
            test.info().annotations.push({
              type: 'login refusal',
              description: `submitted on ${LOGIN}; the route refused the address`,
            });
          }

          const message = shown.getByRole('alert').filter({ hasText: LOGIN_WORDS.invalidEmail });
          await expect(message).toBeVisible();
          await expect(message).toHaveText(LOGIN_WORDS.invalidEmail);
          const input = shown.getByRole('textbox', { name: 'Email' });
          await expect(input).toHaveAttribute('aria-invalid', 'true');
          const describedBy = await input.getAttribute('aria-describedby');
          expect(describedBy).toBeTruthy();
          await expect(page.locator(`[id="${describedBy}"]`)).toHaveText(LOGIN_WORDS.invalidEmail);

          await expectNoSidewaysScroll(page);
          expect(watch.errors).toEqual([]);
        });

        test('Log in: Email support and Make an account go where they say', async ({
          page,
          baseURL,
        }) => {
          const watch = await watchPage(page, baseURL);
          await answerTarget(page, SIGNUP_HREF);
          await openPreview(page, LOGIN);
          await expectNoSidewaysScroll(page);

          const support = page.getByRole('link', { name: LOGIN_WORDS.emailSupport, exact: true });
          await expect(support).toHaveAttribute('href', SUPPORT_MAILTO);
          const mailto = await catchMailto(page);
          await support.click();
          expect(await mailto()).toEqual([SUPPORT_MAILTO]);
          expect(new URL(page.url()).pathname).toBe(LOGIN);

          const account = page.getByRole('link', { name: LOGIN_WORDS.makeAccount, exact: true });
          await expect(account).toHaveAttribute('href', SIGNUP_HREF);
          expect(watch.errors).toEqual([]);
          await account.click();
          await expect(page).toHaveURL((u) => u.pathname === SIGNUP_HREF);
        });
      }

      if (ownsPath(AGENCIES)) {
        test('For agencies: Start a 14-day trial opens the agency trial', async ({
          page,
          baseURL,
        }) => {
          const watch = await watchPage(page, baseURL);
          await answerTarget(page, AGENCY_TRIAL_HREF);
          await openPreview(page, AGENCIES);
          await expectNoSidewaysScroll(page);

          const trial = page.getByRole('link', { name: AGENCIES_WORDS.trial, exact: true });
          await expect(trial).toHaveCount(1);
          await expect(trial).toHaveAttribute('href', AGENCY_TRIAL_HREF);
          expect(watch.errors).toEqual([]);
          await trial.click();
          await expect(page).toHaveURL((u) => u.pathname === AGENCY_TRIAL_HREF);
        });

        test('For agencies: the prospect form refuses a private address and acknowledges a site', async ({
          page,
          baseURL,
        }) => {
          const watch = await watchPage(page, baseURL);
          await openPreview(page, AGENCIES);
          const form = page.getByRole('form', { name: AGENCIES_WORDS.form });
          const field = form.getByRole('textbox', { name: 'Website URL' });
          const button = form.getByRole('button', { name: AGENCIES_WORDS.start });
          const refusal = checkHost('127.0.0.1');
          if (refusal.ok) throw new Error('127.0.0.1 should be refused by checkHost');

          await field.click();
          await field.pressSequentially('127.0.0.1');
          await button.click();
          const alert = form.getByRole('alert');
          await expect(alert).toBeVisible();
          await expect(alert).toHaveText(refusal.message);
          await expect(field).toHaveAttribute('aria-invalid', 'true');
          await expect(field).toBeFocused();

          await field.fill('');
          await field.pressSequentially('example.com');
          await button.click();
          const note = form.getByRole('status');
          await expect(note).toBeVisible();
          await expect(note).toHaveText(AGENCIES_WORDS.previewSent('example.com'));
          await expect(alert).toHaveText('');
          await expect(field).not.toHaveAttribute('aria-invalid', 'true');
          expect(new URL(page.url()).pathname).toBe(AGENCIES);

          await expectNoSidewaysScroll(page);
          expect(watch.errors).toEqual([]);
        });
      }
    });
  }
}
