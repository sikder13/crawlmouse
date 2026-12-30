/**
 * The bodies in D2's parts (research/emails/*.html; Q2's #336 gate, CTO note 023): one orange button
 * per message, its action; the alert's GRADES box; and the alert and summary rows as D2's list, a
 * coloured mark over a bold line, a muted detail and a rule between rows, not a bulleted `<ul>`.
 */
import { describe, expect, it } from 'vitest';
import { MAIL_PREVIEWS } from './previews';
import { gradesBox, itemRows } from './parts';

/** D2's button: the orange cell and its one link. */
const BUTTON = /bgcolor="#f26a2e"><a href="([^"]+)"[^>]*>([^<]+)<\/a>/g;
const buttons = (html: string) =>
  [...html.matchAll(BUTTON)].map((m) => ({ href: m[1], label: m[2] }));

/**
 * Each message's one action, as its label. D2 draws no button on the developer's fix mail (fx_dev)
 * and none is drawn on the founder notices, which go to the owner alone.
 */
const ACTION: Record<string, string | null> = {
  'check-notify': 'Open the result',
  'check-notify-failed': 'See what happened',
  'fix-to-developer': null,
  'trial-reminder': 'What stays and what pauses',
  'trial-reminder-card': 'What stays and what pauses',
  'email-change-confirm': 'Confirm the change',
  'email-change-notice': 'Stop or undo the change',
  'account-delete': 'Confirm the deletion',
  alert: 'Open the check',
  'weekly-summary': 'See every change',
  'agency-plus-contact': null,
  'seat-invite': 'Open the invitation',
  'seat-invite-unnamed': 'Open the invitation',
  'report-confirm': 'Confirm the reports',
  'client-report': 'Open the report',
  'founder-event': null,
  'founder-overflow': null,
  'founder-digest-daily': null,
  'founder-digest-weekly': null,
  'incident-alert': 'Open the incident',
  'incident-recovery': 'Open the incident',
  'weekly-digest': 'See every change',
  'yearly-renewal': 'Open plan settings',
};

describe('one orange button, the message’s action', () => {
  it('names every preview', () => {
    expect(Object.keys(ACTION).sort()).toEqual(MAIL_PREVIEWS.map((p) => p.slug).sort());
  });

  it.each(MAIL_PREVIEWS.map((p) => [p.slug, p] as const))('%s', (slug, p) => {
    const mail = p.render();
    const found = buttons(mail.html);
    const want = ACTION[slug];
    if (want === null || want === undefined) {
      expect(found).toEqual([]);
      return;
    }
    expect(found.map((b) => b.label)).toEqual([want]);
    // The same action is in the text part, with the same link.
    expect(mail.text).toContain(found[0]!.href!.replace(/&amp;/g, '&'));
  });
});

describe('the alert and the weekly summary draw D2’s rows', () => {
  it.each(['alert', 'weekly-summary'])('%s: no bulleted list; each row a ruled cell', (slug) => {
    const html = MAIL_PREVIEWS.find((p) => p.slug === slug)!.render().html;
    expect(html).not.toContain('<ul');
    expect(html).not.toContain('<li');
    expect(html).toMatch(/<td class="em-ln" style="padding:10px 0;border-top:1px solid #dfe3ea">/);
    expect(html).toMatch(/<p class="em-bad"[^>]*>✕ Problem<\/p>/);
  });

  it('the alert carries the GRADES box when a letter moved', () => {
    const html = MAIL_PREVIEWS.find((p) => p.slug === 'alert')!.render().html;
    expect(html).toMatch(/<td class="em-box em-ln"[^>]*><p class="em-mut"[^>]*>Grades<\/p>/);
  });
});

describe('itemRows', () => {
  const rows = itemRows([
    { problem: true, label: 'Problem', line: 'GPTBot <x>', detail: 'in robots.txt · 214 pages' },
    {
      problem: false,
      label: 'Changed',
      line: '17 pages changed content',
      detail: 'on /products/*',
      note: 'Marked done',
      link: { href: 'https://crawlmouse.com/audit/a/fix/b', label: 'Open the fix' },
    },
  ]);

  it('marks a problem in red with ✕ and any other row in muted with •', () => {
    expect(rows).toContain('<p class="em-bad" style="margin:0 0 2px;font:600 13px/1.3');
    expect(rows).toMatch(/color:#b42318">✕ Problem<\/p>/);
    expect(rows).toMatch(/<p class="em-mut"[^>]*>• Changed<\/p>/);
  });

  it('escapes the text, and keeps the row’s note and link', () => {
    expect(rows).toContain('GPTBot &lt;x&gt;');
    expect(rows).toContain('Marked done');
    expect(rows).toMatch(
      /<a class="em-lnk" href="https:\/\/crawlmouse\.com\/audit\/a\/fix\/b"[^>]*>Open the fix<\/a>/,
    );
  });

  it('rules each row from the one above', () => {
    expect(rows.match(/border-top:1px solid #dfe3ea/g)).toHaveLength(2);
  });
});

describe('gradesBox', () => {
  it('is D2’s box: an uppercase muted label over the line, escaped', () => {
    const box = gradesBox('Grades', 'AI readability C → D <b>');
    expect(box).toMatch(
      /<td class="em-box em-ln" style="background:#f5f7fa;border:1px solid #dfe3ea;border-radius:8px;padding:14px 16px">/,
    );
    expect(box).toMatch(/text-transform:uppercase;color:#475467">Grades<\/p>/);
    expect(box).toContain('AI readability C → D &lt;b&gt;');
  });
});
