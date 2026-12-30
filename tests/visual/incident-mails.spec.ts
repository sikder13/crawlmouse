import { test, expect } from './pw';
import { openPreview } from './pages';
import { LAB_PREVIEW_HOST } from '../../apps/web/lib/v2/mail/templates/preview-index';

/**
 * S-660: the incident alert, the recovery and the weekly digest, opened as development-only previews
 * for the lab site (`?site=lab`). Each message's heading, subject and links are read in the frame a
 * browser draws it in. The previews render fixture data; nothing here sends an email.
 */
const ID = '[0-9a-f-]{36}';

const MAILS = [
  {
    path: '/mail-preview/incident-alert?site=lab',
    subject: `Urgent: ChatGPT search is blocked on ${LAB_PREVIEW_HOST}`,
    heading: `ChatGPT search is blocked on ${LAB_PREVIEW_HOST}`,
    links: [
      ['Open the incident', `/alerts/${ID}`],
      ['I’m on it', `/alerts/${ID}\\?confirm=acknowledge`],
      ['This is intended', `/alerts/${ID}\\?confirm=intended`],
      ['Change your alert rules', '/alerts'],
    ],
    absent: ['Open the site'],
  },
  {
    path: '/mail-preview/incident-recovery?site=lab',
    subject: `ChatGPT search is allowed again on ${LAB_PREVIEW_HOST}, after 3 h 12 min`,
    heading: `ChatGPT search is allowed again on ${LAB_PREVIEW_HOST}, after 3 h 12 min`,
    rows: [
      'What changedrobots.txt allows OAI-SearchBot again',
      'What it wasrobots.txt blocked OAI-SearchBot',
      `Wherehttps://${LAB_PREVIEW_HOST}/robots.txt`,
    ],
    links: [['Open the incident', `/alerts/${ID}`]],
    absent: ['I’m on it', 'This is intended', 'Open the site'],
  },
  {
    path: '/mail-preview/weekly-digest?site=lab',
    subject: 'Worth knowing this week: 2 changes on 1 site',
    heading: 'Worth knowing this week',
    links: [
      ['Open the site', `/sites/${ID}`],
      ['See every change', '/changes'],
    ],
    absent: ['Open the incident', 'I’m on it', 'This is intended'],
  },
] as const;

for (const m of MAILS) {
  test(`${m.path}: the heading and the links, for the lab site`, async ({ page }) => {
    await openPreview(page, m.path);
    await expect(page.getByText(`Subject: ${m.subject}`, { exact: true })).toBeVisible();

    const mail = page.frameLocator('[data-mail-frame]');
    await expect(mail.getByRole('heading', { level: 1 })).toHaveText(m.heading);
    await expect(mail.locator('body')).toContainText(LAB_PREVIEW_HOST);
    if ('rows' in m) await expect(mail.locator('.em-ln')).toHaveText([...m.rows]);
    for (const [name, path] of m.links) {
      const link = mail.getByRole('link', { name, exact: true });
      await expect(link).toBeVisible();
      await expect(link).toHaveAttribute('href', new RegExp(`^https://[^/]+${path}$`));
    }
    await expect(mail.getByRole('link', { name: 'Unsubscribe', exact: true })).toBeVisible();
    for (const name of m.absent) {
      await expect(mail.getByRole('link', { name, exact: true })).toHaveCount(0);
    }
  });
}
