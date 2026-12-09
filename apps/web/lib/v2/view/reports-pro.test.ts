import { describe, expect, it } from 'vitest';
import { fixture } from '../fixtures';
import { proReportsProofs, proReportsPublicLinks } from './reports-pro';

const bad = fixture('bad-site');
const ACCOUNT = 'a0000000-0000-4000-8000-000000000001';

describe('Proof cards', () => {
  it('one card per fix whose verification stands: nahltech.com’s Fix …14, B 79 → B+ 84', () => {
    const cards = proReportsProofs(bad, { accountId: ACCOUNT, now: bad.as_of });
    expect(cards.map((c) => c.heading)).toHaveLength(1);
    const [card] = cards;
    expect(card!.heading).toMatch(/^Fix \d\d on nahltech\.com: .+\.$/);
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
