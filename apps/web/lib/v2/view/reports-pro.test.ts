import { describe, expect, it } from 'vitest';
import { fixture } from '../fixtures';
import { proReportsProofs, proReportsPublicLinks, proReportsView } from './reports-pro';
import { reportsView } from './reports';

const bad = fixture('bad-site');
const ACCOUNT = 'a0000000-0000-4000-8000-000000000001';

describe('Proof cards', () => {
  it('one card per fix whose verification stands: nahltech.com’s Fix …14, B 79 → B+ 84', () => {
    const cards = proReportsProofs(bad, { accountId: ACCOUNT, now: bad.as_of });
    expect(cards.map((c) => c.heading)).toHaveLength(1);
    const [card] = cards;
    expect(card!.heading).toMatch(/^Fix [1-9]\d* on nahltech\.com: .+\.$/);
    // Marked done 28 Oct 15:20Z; verified by the scheduled check …0c of 30 Oct (Indiana, EDT).
    expect(card!.line).toBe('Marked done Wed 28 Oct, proven by the weekly check of Fri 30 Oct.');
    expect(card!.before).toEqual({ label: 'Before · Mon 26 Oct', value: 'Technical SEO B 79' });
    expect(card!.after).toEqual({ label: 'After · Fri 30 Oct', value: 'Technical SEO B+ 84' });
    expect(card!.href).toMatch(/^\/audit\/c0000000-0000-4000-8000-00000000000c\/fix\//);
  });

  it('none before the proof exists', () => {
    expect(proReportsProofs(bad, { accountId: ACCOUNT, now: '2026-10-29T12:00:00Z' })).toEqual([]);
  });
});

describe('Public links', () => {
  it('the site’s minted link: example-outfitter-25oct, first audit, made Sat 24 Oct', () => {
    expect(proReportsPublicLinks(bad, { accountId: ACCOUNT, now: bad.as_of })).toEqual([
      {
        key: '60000000-0000-4000-8000-000000000004',
        url: 'crawlmouse.com/r/example-outfitter-25oct',
        href: '/r/example-outfitter-25oct',
        line: 'example-outfitter.com · first audit · made Sat 24 Oct',
      },
    ]);
  });

  it('none before it was made', () => {
    expect(proReportsPublicLinks(bad, { accountId: ACCOUNT, now: '2026-10-25T02:45:00Z' })).toEqual(
      [],
    );
  });
});

describe('The headline', () => {
  it('the "made" frame: the weekly check’s PDF of Fri 30 Oct, the day it was made', () => {
    // Report …01: audit_pdf, made by the scheduled check 30 Oct 10:04Z (06:04 EDT), covering check
    // …06 (Technical SEO B 79, AI readability F 22, 16 fixes, none resolved), 1,258,291 bytes.
    const v = proReportsView(
      bad,
      { accountId: ACCOUNT, now: '2026-10-30T13:00:00Z' },
      {},
      '/reports',
    );
    const h = v.headline!;
    expect(h.situation).toBe('made');
    expect(h.meta).toBe('Fri 30 Oct 2026 · 06:04 EDT');
    expect(h.title).toBe('The PDF of Friday’s check is ready.');
    expect(h.lead).toBe(
      'The weekly check made it for example-outfitter.com. Download it, or make a link that works for 30 days without an account.',
    );
    expect(h.actions).toHaveLength(1);
    expect(h.actions[0]!.label).toMatch(/^Download/);
    expect(h.actions[0]!.href).toContain('60000000-0000-4000-8000-000000000001');
    expect(h.evidence!.rows).toEqual([
      { label: 'Technical SEO', value: 'B 79', note: null },
      { label: 'AI readability', value: 'F 22', note: null },
      { label: 'Open fixes', value: '16', note: 'Each with its steps' },
      { label: 'Size', value: '1.2 MB', note: null },
    ]);
  });

  it('a day after the PDF was made it is not the headline', () => {
    const v = proReportsView(
      bad,
      { accountId: ACCOUNT, now: '2026-10-31T10:05:00Z' },
      {},
      '/reports',
    );
    expect(v.headline?.situation).not.toBe('made');
  });

  it('keeps the live page’s made rows', () => {
    const v = proReportsView(bad, { accountId: ACCOUNT, now: bad.as_of }, {}, '/reports');
    expect(v.made.rows.map((r) => r.key)).toEqual(
      reportsView(bad, { accountId: ACCOUNT, now: bad.as_of }, {}, '/reports').made.rows.map(
        (r) => r.key,
      ),
    );
  });
});

describe('The proof headline', () => {
  it('the "proof" frame once the PDF is a day old: nahltech.com’s fix, proven Fri 30 Oct', () => {
    const at = (now: string) =>
      proReportsView(bad, { accountId: ACCOUNT, now }, {}, '/reports').headline;
    const h = at('2026-10-31T12:00:00Z')!;
    expect(h.situation).toBe('proof');
    expect(h.meta).toMatch(/^Fri 30 Oct 2026 · 06:\d\d EDT · weekly check$/);
    expect(h.title).toMatch(/nahltech\.com/);
    expect(h.evidence!.rows.map((r) => r.value)).toEqual([
      'Technical SEO B 79',
      'Technical SEO B+ 84',
    ]);
    expect(h.actions.map((a) => a.label)).toEqual(['Open the proof']);
    // A week after the proof it is not this week's news.
    expect(at('2026-11-07T12:00:00Z')?.situation).not.toBe('proof');
  });
});

describe('No site yet', () => {
  it('the "empty" frame, before example-outfitter.com is added at 02:31:40Z', () => {
    const d = structuredClone(bad);
    d.accounts[0]!.state_history[0]!.since = '2026-10-25T02:30:00Z';
    d.seats[0]!.accepted_at = '2026-10-25T02:30:00Z';
    const h = proReportsView(
      d,
      { accountId: ACCOUNT, now: '2026-10-25T02:31:00Z' },
      {},
      '/reports',
    ).headline!;
    expect(h.situation).toBe('empty');
    expect(h.meta).toBe('Sat 24 Oct 2026 · Pro trial, day 1 of 14');
    expect(h.title).toBe('No reports yet. They are made from a site’s checks.');
    expect(h.actions).toEqual([
      { label: 'Add a site', href: '/dashboard#add-site', primary: true },
    ]);
    expect(h.evidence!.rows.map((r) => r.label)).toEqual([
      'PDF audit report',
      'Compare two checks',
      'Raw data',
      'Public audit link',
    ]);
  });
});
