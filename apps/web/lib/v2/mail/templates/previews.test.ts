import { describe, expect, it } from 'vitest';
import { buildOutgoing } from '../headers';
import { MAIL_KINDS } from '../types';
import { foreignTargets } from './inspect';
import { LAB_PREVIEW_HOST } from './preview-index';
import { MAIL_PREVIEWS, mailPreview } from './previews';

describe('the mail preview registry (D2)', () => {
  it('previews every kind that has a template, under unique, path-safe slugs', () => {
    const kinds = new Set(MAIL_PREVIEWS.map((p) => p.kind));
    expect(MAIL_KINDS.filter((k) => !kinds.has(k))).toEqual([]);
    const slugs = MAIL_PREVIEWS.map((p) => p.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    for (const s of slugs) expect(s).toMatch(/^[a-z0-9-]+$/);
    expect(mailPreview('check-notify')?.kind).toBe('check_notify');
    expect(mailPreview('nope')).toBeUndefined();
  });

  it.each(MAIL_PREVIEWS.map((p) => [p.slug, p] as const))(
    '%s renders a sendable message whose links are all ours',
    (_, p) => {
      const m = p.render();
      expect(foreignTargets(m)).toEqual([]);
      expect(() =>
        buildOutgoing({ to: 'a@example.com', mail: m, idempotencyKey: 'k' }),
      ).not.toThrow();
      expect(m.text.length).toBeGreaterThan(0);
    },
  );
});

describe('the client report preview shows the R-1 layout', () => {
  it('the summary, the fixes shipped and the grade trend, in order, and the attached PDF named', () => {
    const m = mailPreview('client-report')!.render();
    const at = (s: string) => m.text.indexOf(s);
    for (const s of [
      'Summary',
      'The Technical SEO grade is ',
      'Fixes shipped since the last report',
      'Link the 3 orphan pages from their sections',
      'Grade trend',
      'Open the report: ',
      'The report is attached as a PDF: ',
      'Pause these reports: ',
    ]) {
      expect(at(s), s).toBeGreaterThan(-1);
    }
    expect(at('Summary')).toBeLessThan(at('Fixes shipped'));
    expect(at('Fixes shipped')).toBeLessThan(at('Grade trend'));
    expect(at('Grade trend')).toBeLessThan(at('Open the report'));
    // The trend is a table with column headers in the HTML part.
    expect(m.html).toContain('Technical SEO');
    expect(m.html).toContain('AI readability');
    expect(m.attachments?.map((a) => a.filename)).toEqual([
      expect.stringMatching(/^[A-Za-z0-9][A-Za-z0-9.-]*\.pdf$/),
    ]);
    expect(m.text).toContain(`attached as a PDF: ${m.attachments![0]!.filename}.`);
  });
});

describe('the alert and summary previews show the lines rulings-3 added', () => {
  it('the alert: counts in the opening line, a grade line, a fix link and where phrases', () => {
    const m = mailPreview('alert')!.render();
    expect(m.text).toMatch(
      /^The check on \w{3} \d+ \w{3} at \d\d:\d\d [A-Z]{3,4} found \d+ problems? /m,
    );
    expect(m.text).toMatch(/^(Technical SEO|AI readability) [A-F][+-]? → [A-F][+-]?/m);
    expect(m.text).toMatch(
      /^ {2}Open the fix: https:\/\/crawlmouse\.com\/audit\/[0-9a-f-]+\/fix\/[0-9a-f-]+$/m,
    );
    expect(m.text).toContain('  in robots.txt · ');
    expect(m.text).toContain('  across the site · ');
    expect(m.text).not.toContain('America/');
  });

  it('the summary: the same where phrases, over the site’s week', () => {
    const m = mailPreview('weekly-summary')!.render();
    expect(m.text).toContain('  across the site · ');
    expect(m.text).toContain('  in robots.txt · ');
  });
});

describe('the previews a sample is built from', () => {
  it.each(['alert', 'weekly-summary', 'incident-alert', 'incident-recovery', 'weekly-digest'])(
    '%s takes a real unsubscribe link in place of its stand-in, in both bodies',
    (slug) => {
      const url = 'https://crawlmouse.com/unsubscribe?t=REALpayload.REALsig';
      const m = mailPreview(slug)!.render({ unsubscribeUrl: url });
      expect(m.html).toContain(url);
      expect(m.text).toContain(url);
      expect(`${m.html}${m.text}`).not.toContain('PREVIEW');
    },
  );

  it('the summary’s days hold every change it lists', () => {
    const m = mailPreview('weekly-summary')!.render();
    // Worked by hand from bad-site's changes, dated 25, 27 and 30 Oct UTC: the days run from 25 Oct
    // 00:00 UTC (24 Oct 20:00 in Indianapolis, where the preview is read) to the end of 30 Oct.
    expect(m.text).toContain('What your checks found from 24 Oct to 30 Oct.');
  });
});

describe('the incident previews (S-660)', () => {
  it.each([
    ['incident-alert', 'Incident alert', 'alert'],
    ['incident-recovery', 'Incident recovery', 'alert'],
    ['weekly-digest', 'Weekly digest', 'weekly_summary'],
  ])('%s is listed, and names the lab site when asked', (slug, name, kind) => {
    const p = mailPreview(slug)!;
    expect([p.name, p.kind]).toEqual([name, kind]);
    expect(p.render().text).toContain('example-outfitter.com');
    const lab = p.render({ host: LAB_PREVIEW_HOST });
    expect(lab.text).toContain('sentinel.lab.crawlmouse.com');
    expect(lab.text + lab.html).not.toContain('example-outfitter.com');
  });

  it('show one robots.txt cause, seen by the hourly robots.txt read, and no firewall', () => {
    const alert = mailPreview('incident-alert')!.render();
    expect(alert.subject).toBe('Urgent: ChatGPT search is blocked on example-outfitter.com');
    expect(alert.text).toContain('What changed: robots.txt now blocks OAI-SearchBot\n');
    expect(alert.text).toContain('How it was seen: Hourly robots.txt read');
    const recovery = mailPreview('incident-recovery')!.render();
    expect(recovery.subject).toBe(
      'ChatGPT search is allowed again on example-outfitter.com, after 3 h 12 min',
    );
    expect(recovery.text).toContain(
      'What changed: robots.txt allows OAI-SearchBot again\nWhat it was: robots.txt blocked OAI-SearchBot\nWhere: ',
    );
    const digest = mailPreview('weekly-digest')!.render();
    expect(digest.text.match(/How it was seen: .*/g)).toEqual([
      'How it was seen: Daily watch',
      'How it was seen: Daily watch',
    ]);
    for (const m of [alert, recovery, digest]) expect(m.text).not.toMatch(/firewall|403/);
  });
});

describe('the trial reminder’s previews (N6)', () => {
  it('show both variants: no card on Pro, and a card on file on Agency', () => {
    const noCard = mailPreview('trial-reminder')!.render();
    expect(noCard.subject).toMatch(/^Your Crawlmouse Pro trial ends /);
    expect(noCard.text).toContain('No card is on file, so nothing is charged.');
    const card = mailPreview('trial-reminder-card')!;
    expect(card.kind).toBe('trial_reminder');
    const m = card.render();
    expect(m.subject).toMatch(/^Your Crawlmouse Agency trial ends /);
    expect(m.text).toContain('Then the card on file is charged for Agency');
    expect(m.text).not.toContain('No card is on file');
  });
});
