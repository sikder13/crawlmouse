import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { renderPdf } from '../../lib/v2/reports/pdf';

/**
 * Issue #516 (UI-4): the report actions, pressed in a browser on the preview screens, which answer
 * only off Vercel. The routes that make a link and a PDF need a signed-in account, so the test
 * answers for them; the PDF it answers with is drawn by the product's own renderer.
 *
 * Chrome and Firefox: `pnpm --filter @crawlmouse/web exec playwright test -c tests/e2e/ui4.config.ts`.
 */
const OVERVIEW = '/v2-preview/screens/result/challenged';
const REPORTS = '/v2-preview/screens/reports-pro';
const SEGMENT = '/v2-preview/screens/segment/access/challenged';
const REPORT = '60000000-0000-4000-8000-000000000001';
const NAHLTECH = '50000000-0000-4000-8000-000000000002';

// `next dev` compiles a preview on its first visit.
test.setTimeout(180_000);
test.use({ actionTimeout: 15_000 });

async function open(page: Page, path: string) {
  const res = await page.goto(path, { waitUntil: 'load' });
  expect(res?.status(), path).toBe(200);
  // React has attached its handlers once the network is quiet; a click before that is lost.
  await page.waitForLoadState('networkidle');
}

const header = (page: Page) => page.getByRole('banner');

/** Answers for the routes that make and serve the audit's PDF. */
async function servePdf(page: Page) {
  const pdf = await renderPdf({
    title: 'Audit report',
    lines: ['example.com'],
    sections: [{ heading: 'Grades', blocks: [{ type: 'text', text: 'Technical SEO: A' }] }],
    notMeasured: [],
    footer: { text: 'Crawlmouse', href: 'https://crawlmouse.com/' },
  });
  await page.route('**/api/reports', (route) =>
    route.fulfill({ status: 201, json: { reportId: REPORT } }),
  );
  await page.route(`**/api/report-files/${REPORT}/download`, (route) =>
    route.fulfill({
      body: Buffer.from(pdf),
      headers: {
        'content-type': 'application/pdf',
        'content-disposition': 'attachment; filename="audit.pdf"',
      },
    }),
  );
}

test('Share in the overview header opens a panel and shows the link it makes', async ({ page }) => {
  await page.route('**/api/reports/mint', (route) =>
    route.fulfill({ json: { slug: 'a-link', alreadyPublic: false } }),
  );
  await open(page, `${OVERVIEW}?live=pro`);
  await header(page).getByRole('button', { name: 'Share', exact: true }).click();
  const panel = page.getByRole('dialog', { name: 'Share this audit' });
  await expect(panel).toBeVisible();
  await panel.getByRole('button', { name: 'Create a public link' }).click();
  await expect(panel.getByText(/\/r\/a-link$/)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await expect(header(page).getByRole('button', { name: 'Share', exact: true })).toBeFocused();
});

test('Download PDF in the overview header downloads a PDF', async ({ page }) => {
  await servePdf(page);
  await open(page, `${OVERVIEW}?live=pro`);
  const downloading = page.waitForEvent('download');
  await header(page).getByRole('button', { name: 'Download PDF' }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe('audit.pdf');
  expect(
    readFileSync(await download.path())
      .subarray(0, 5)
      .toString(),
  ).toBe('%PDF-');
  await expect(header(page).getByRole('status')).toHaveText('The PDF is downloading.');
});

/**
 * Presses "Make the PDF" with its answer held back, and gives the bodies it posts. The form's answer
 * is sent to a frame: the runner reads nothing from a page whose own navigation is under way.
 */
async function pressMakeAndHold(page: Page): Promise<string[]> {
  const posted: string[] = [];
  await page.route('**/api/reports', (route) => {
    posted.push(route.request().postData() ?? '');
  });
  const make = page.getByRole('button', { name: 'Make the PDF' });
  await make.evaluate((button: HTMLButtonElement) => {
    const frame = document.createElement('iframe');
    frame.name = 'answer';
    frame.hidden = true;
    document.body.append(frame);
    button.form!.target = 'answer';
  });
  await make.click();
  return posted;
}

test('Make the PDF shows progress while it works, and posts once', async ({ page }) => {
  await open(page, `${REPORTS}?live=1`);
  const posted = await pressMakeAndHold(page);
  const working = page.getByRole('button', { name: 'Making the PDF…' });
  await expect(working).toBeVisible();
  await expect(working).toHaveAttribute('aria-busy', 'true');
  await working.click();
  await expect.poll(() => posted.length).toBe(1);
  expect(posted[0]).toContain('kind=audit_pdf');
});

test('Show changes the site the card makes reports for, and lands on the card', async ({
  page,
}) => {
  await open(page, REPORTS);
  const card = page.getByRole('region', { name: 'Make a report' });
  await expect(card).toContainText('For example-outfitter.com');
  await card.getByRole('combobox', { name: 'Site' }).selectOption(NAHLTECH);
  await card.getByRole('button', { name: 'Show' }).click();
  await expect(card).toContainText('For nahltech.com');
  await expect(card.getByRole('button', { name: 'Show' })).toBeInViewport();
});

test('locked Free exports open the upgrade prompt', async ({ page }) => {
  for (const [path, name] of [
    [SEGMENT, 'Export CSV with Pro'],
    [`${OVERVIEW}?live=free`, 'Download PDF'],
  ] as const) {
    await open(page, path);
    await page.getByRole('button', { name }).click();
    const prompt = page.getByRole('dialog', { name: 'This export needs Pro' });
    await expect(prompt).toBeVisible();
    await expect(prompt.getByRole('link', { name: 'See the Pro plan' })).toHaveAttribute(
      'href',
      '/settings/plan',
    );
    await prompt.getByRole('button', { name: 'Close' }).click();
    await expect(prompt).toHaveCount(0);
  }
});

for (const theme of ['light', 'dark'] as const) {
  for (const width of [1280, 390]) {
    test(`nothing is cut off, ${theme}, ${width} px`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme: theme });
      // Left in the output folder for a reviewer to look at.
      const shot = async (name: string) => {
        const sideways = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(sideways, name).toBeLessThanOrEqual(0);
        await page.screenshot({
          path: testInfo.outputPath(`${name}-${theme}-${width}-${testInfo.project.name}.png`),
        });
      };
      await servePdf(page);
      await open(page, `${OVERVIEW}?live=pro`);
      await shot('overview');
      const downloading = page.waitForEvent('download');
      await header(page).getByRole('button', { name: 'Download PDF' }).click();
      await downloading;
      await shot('overview-downloaded');
      await header(page).getByRole('button', { name: 'Share', exact: true }).click();
      await shot('share');
      await open(page, SEGMENT);
      await page.getByRole('button', { name: 'Export CSV with Pro' }).click();
      await shot('upgrade');
      await page.unroute('**/api/reports');
      await open(page, `${REPORTS}?live=1#make-report`);
      await pressMakeAndHold(page);
      await expect(page.getByRole('button', { name: 'Making the PDF…' })).toBeVisible();
      await shot('making');
    });
  }
}
