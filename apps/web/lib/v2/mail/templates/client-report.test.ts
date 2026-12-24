import { describe, expect, it } from 'vitest';
import type { ClientSections } from '../../reports/client-report-doc';
import { buildOutgoing, HeaderRefused, unsubscribeHeaders } from '../headers';
import { reportPauseUrl } from '../links';
import { clientReport, MAIL_FIX_ROWS, type ClientReportInput } from './client-report';
import { para } from './parts';
import { bodyAnchorCount, foreignTargets, bodyTargets, textUrls } from './inspect';

const SHARE = 'S'.repeat(22);
const PAUSE = 'P'.repeat(43);
const REPORT = `https://crawlmouse.com/s/${SHARE}`;
const PAUSE_LINK = `https://crawlmouse.com/s/pause/${PAUSE}`;
const HOSTILE = '<script>x</script>"\'&\r\nBcc: victim@example.com https://evil.example/';

const input = (over: Partial<ClientReportInput> = {}): ClientReportInput => ({
  agencyName: 'Summit Digital',
  host: 'example.com',
  headline: 'AI readability went from D to B',
  lines: ['example.com', 'Checked Fri 30 Oct'],
  footer: 'Checked with Crawlmouse · Fri 30 Oct',
  shareToken: SHARE,
  pauseToken: PAUSE,
  ...over,
});

describe('client-report (CC-31 D8)', () => {
  it('names the site and the agency in the subject, and shows the document’s headline and lines as given', () => {
    const m = clientReport(input());
    expect(m.subject).toBe('Report for example.com from Summit Digital');
    expect(m.text.split('\n').slice(0, 3)).toEqual([
      'AI readability went from D to B',
      'example.com',
      'Checked Fri 30 Oct',
    ]);
    expect(m.html).toMatch(/<h1[^>]*>AI readability went from D to B<\/h1>/);
    expect(m.html).toContain(para('example.com') + para('Checked Fri 30 Oct'));
  });

  it('links the report and the pause page, and nothing else', () => {
    const m = clientReport(input());
    expect(bodyTargets(m.html)).toEqual([REPORT, PAUSE_LINK]);
    expect(bodyAnchorCount(m.html)).toBe(2);
    expect(textUrls(m.text)).toEqual([REPORT, PAUSE_LINK]);
    expect(m.text).toContain(`Open the report: ${REPORT}`);
    expect(m.text).toContain(`Pause these reports: ${PAUSE_LINK}`);
  });

  it('ends with the document’s closing line, as given', () => {
    const m = clientReport(input());
    expect(m.text).toContain('\nChecked with Crawlmouse · Fri 30 Oct\n');
    expect(m.html).toContain('Checked with Crawlmouse · Fri 30 Oct</p>');
  });

  it('states nothing the document did not give it: no digit beyond the input’s own', () => {
    const m = clientReport(
      input({ headline: 'Nothing blocks the site', lines: ['example.com'], footer: 'Checked' }),
    );
    const words = `${m.subject}\n${m.text.replace(/https:\/\/\S+/g, '')}`;
    expect(words).not.toMatch(/\d/);
    expect(words).not.toMatch(/\bgrades?\b|\bscores?\b/i);
  });

  it('names no agency when the account has no name', () => {
    const m = clientReport(input({ agencyName: null }));
    expect(m.subject).toBe('Report for example.com');
  });

  it('its pause link is the one List-Unsubscribe carries', () => {
    const m = clientReport(input());
    const out = buildOutgoing({
      to: 'a@example.com',
      mail: m,
      idempotencyKey: 'client_report:x',
      headers: unsubscribeHeaders({ url: reportPauseUrl(PAUSE) }),
    });
    expect(out.headers).toEqual({
      'List-Unsubscribe': `<${PAUSE_LINK}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    });
    expect(bodyTargets(m.html)).toContain(PAUSE_LINK);
  });

  it.each(['agencyName', 'host', 'headline', 'footer'] as const)(
    'escapes, bounds and folds %s, and never links it',
    (field) => {
      const m = clientReport(input({ [field]: HOSTILE.repeat(20) }));
      expect(m.html).not.toContain('<script>');
      expect(m.subject).not.toMatch(/[\r\n]/);
      expect(m.subject.length).toBeLessThanOrEqual(200);
      expect(foreignTargets(m)).toEqual([]);
      expect(bodyTargets(m.html)).toEqual([REPORT, PAUSE_LINK]);
      expect(() =>
        buildOutgoing({ to: 'a@example.com', mail: m, idempotencyKey: 'client_report:x' }),
      ).not.toThrow();
    },
  );

  it('escapes and bounds each line', () => {
    const m = clientReport(input({ lines: [HOSTILE.repeat(20), 'second'] }));
    expect(m.html).not.toContain('<script>');
    expect(foreignTargets(m)).toEqual([]);
    expect(m.text.split('\n')[1]!.length).toBeLessThanOrEqual(300);
    expect(m.text.split('\n')[2]).toBe('second');
  });

  describe('R-1: the summary, fixes shipped, trend and attachment', () => {
    const sections = {
      summaryHeading: 'Summary',
      summary: [
        'The Technical SEO grade is B+ (84 of 100), up from B (79 of 100) at the last report.',
        'This check found no open problems.',
      ],
      fixes: {
        heading: 'Fixes shipped since the last report',
        empty: null,
        columns: ['Fix', 'Where', 'Date verified'],
        rows: Array.from({ length: MAIL_FIX_ROWS + 2 }, (_, i) => [
          `Fix number ${i + 1}`,
          'https://client.example/',
          '30 Oct 2026, 10:01 UTC',
        ]),
      },
      trend: {
        heading: 'Grade trend',
        empty: null,
        columns: ['Checked', 'Technical SEO', 'AI readability'],
        rows: [
          ['26 Oct 2026, 19:01 UTC', 'B (79 of 100)', 'A (93 of 100)'],
          ['30 Oct 2026, 10:01 UTC', 'B+ (84 of 100)', 'A (93 of 100)'],
        ],
      },
    } satisfies ClientSections;
    const attachment = {
      filename: 'crawlmouse-example.com-2026-11-13-report.pdf',
      content: new Uint8Array([1]),
    };

    it('shows the summary, then the fixes, then the trend, before the report link', () => {
      const m = clientReport(input({ sections }));
      const at = (s: string) => m.text.indexOf(s);
      expect(at('Summary')).toBeGreaterThan(at('Checked Fri 30 Oct'));
      expect(at(sections.summary[0]!)).toBeGreaterThan(at('Summary'));
      expect(at('Fixes shipped since the last report')).toBeGreaterThan(at(sections.summary[1]!));
      expect(at('Grade trend')).toBeGreaterThan(at('Fix number 1'));
      expect(at('Open the report:')).toBeGreaterThan(at('B+ (84 of 100) · A (93 of 100)'));
      // Headings in order under the title, and the trend as a table with column headers.
      expect(
        m.html.match(/<h[12][^>]*>[^<]*<\/h[12]>/g)!.map((h) => h.replace(/<[^>]+>/g, '')),
      ).toEqual([
        'AI readability went from D to B',
        'Summary',
        'Fixes shipped since the last report',
        'Grade trend',
      ]);
      expect(m.html).toContain('<th scope="col"');
    });

    it('lists at most MAIL_FIX_ROWS fixes and counts the rest; their addresses stay in the report', () => {
      const m = clientReport(input({ sections }));
      expect(m.text).toContain(`Fix number ${MAIL_FIX_ROWS}`);
      expect(m.text).not.toContain(`Fix number ${MAIL_FIX_ROWS + 1}`);
      expect(m.text).toContain('And 2 more fixes, listed in the report.');
      expect(textUrls(m.text)).toEqual([REPORT, PAUSE_LINK]);
      expect(bodyTargets(m.html)).toEqual([REPORT, PAUSE_LINK]);
    });

    it('S-531: names no section the agency left out of the report', () => {
      const left = { ...sections, summaryHeading: null, summary: [], fixes: null };
      const m = clientReport(input({ sections: left }));
      for (const part of [m.text, m.html]) {
        expect(part).toContain('Grade trend');
        expect(part).not.toContain('Summary');
        expect(part).not.toContain('Fixes shipped');
      }
    });

    it('says so in a section’s own sentence when it has no rows', () => {
      const m = clientReport(
        input({
          sections: {
            ...sections,
            fixes: {
              ...sections.fixes,
              empty: 'No fixes were verified since the last report.',
              rows: [],
            },
            trend: { ...sections.trend, empty: 'First report: no trend yet.', rows: [] },
          },
        }),
      );
      expect(m.text).toContain(
        'Fixes shipped since the last report\nNo fixes were verified since the last report.',
      );
      expect(m.text).toContain('Grade trend\nFirst report: no trend yet.');
    });

    it('names the attached PDF in the text and carries it as the message’s attachment', () => {
      const m = clientReport(input({ sections, attachment }));
      expect(m.attachments).toEqual([attachment]);
      expect(m.text).toContain(`The report is attached as a PDF: ${attachment.filename}.`);
      const out = buildOutgoing({
        to: 'a@example.com',
        mail: m,
        idempotencyKey: 'client_report:x',
      });
      expect(out.attachments).toEqual([attachment]);
      expect(out.idempotencyKey).toBe('client_report:x');
    });

    it('without a PDF the message still reads complete, with the link, and has no attachment field', () => {
      const m = clientReport(input({ sections, attachment: null }));
      expect(m.attachments).toBeUndefined();
      expect(m.text).not.toContain('attached');
      expect(m.text).toContain(`Open the report: ${REPORT}`);
      const out = buildOutgoing({
        to: 'a@example.com',
        mail: m,
        idempotencyKey: 'client_report:x',
      });
      expect('attachments' in out).toBe(false);
    });

    it('a document made before R-1 is shown as before', () => {
      expect(clientReport(input({ sections: null }))).toEqual(clientReport(input()));
    });

    it('refuses an attachment name that is not a plain file name', () => {
      const m = clientReport(input({ attachment: { ...attachment, filename: '../x\r\n.pdf' } }));
      expect(() =>
        buildOutgoing({ to: 'a@example.com', mail: m, idempotencyKey: 'client_report:x' }),
      ).toThrow(HeaderRefused);
    });
  });

  it.each([
    ['shareToken', ''],
    ['shareToken', 'S'.repeat(21)],
    ['shareToken', 'S'.repeat(43)],
    ['shareToken', 'pause/../../evil-evil-evil'],
    ['pauseToken', ''],
    ['pauseToken', 'P'.repeat(22)],
    ['pauseToken', '../../evil'],
  ] as const)('refuses a %s that is not one (%j), rather than linking it', (field, value) => {
    expect(() => clientReport(input({ [field]: value }))).toThrow(RangeError);
  });
});
