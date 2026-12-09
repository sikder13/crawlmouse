/**
 * The site page's headline (d1 v2-site.html screens 1, 3 and 10): a sentence built from the latest
 * check's own records, or the site's host when they hold nothing to say.
 */
import { describe, expect, it } from 'vitest';
import type { Check } from '@crawlmouse/types/v2';
import { fixture } from '../fixtures';
import { siteHeadline } from './site-headline';
import { siteView } from './site';

const BAD_ACCOUNT = 'a0000000-0000-4000-8000-000000000001';
const OUTFITTER = '50000000-0000-4000-8000-000000000001';
const HOST = 'example-outfitter.com';
const ZONE = 'America/New_York';
const bad = fixture('bad-site');
const check = (n: string) =>
  bad.checks.find((c) => c.id === `c0000000-0000-4000-8000-00000000000${n}`)!;
const input = (result: Check, prev: Check | null) => ({
  host: HOST,
  result,
  prev,
  changes: bad.changes,
  fixEvents: bad.fix_events,
  fixes: bad.fixes,
  zone: ZONE,
});

describe('the site headline', () => {
  it('names the crawler the latest check found blocked, since the check before it (screen 1)', () => {
    expect(siteHeadline(input(check('6'), check('5'))).title).toBe(
      'Since Thursday’s check, Claude-SearchBot is blocked on example-outfitter.com.',
    );
  });

  it('names only crawlers whose verdict at that check is a blocking one, and carries the verdicts', () => {
    const h = siteHeadline(input(check('6'), check('5')));
    const verdict = check('6').crawlers.find((c) => c.ua === 'Claude-SearchBot')!.verdict;
    expect(h.verdicts).toEqual([verdict]);
    const unblocked = {
      ...check('6'),
      crawlers: check('6').crawlers.map((c) => ({ ...c, verdict: 'allowed' as const })),
    };
    expect(siteHeadline(input(unblocked as Check, check('5'))).title).toBe(HOST);
  });

  it('says a crawler is still blocked at a later check that found nothing new (screen 10)', () => {
    const later = {
      ...check('6'),
      id: 'c0000000-0000-4000-8000-0000000000ff',
      previous_check_id: check('6').id,
    };
    expect(siteHeadline(input(later, check('6'))).title).toBe(
      'Claude-SearchBot is still blocked on example-outfitter.com.',
    );
  });

  it('says a fix is open again when the latest check reopened it (screen 3)', () => {
    expect(siteHeadline(input(check('4'), check('3'))).title).toBe('Fix 2 is open again.');
  });

  it('is the host when the latest check holds none of those', () => {
    expect(siteHeadline(input(check('3'), check('2')))).toEqual({ title: HOST, verdicts: [] });
  });

  it('heads the site page, which keeps the host for its top bar', () => {
    const v = siteView(bad, { accountId: BAD_ACCOUNT, now: bad.as_of }, OUTFITTER);
    expect(v.header.title).toBe(
      'Since Thursday’s check, Claude-SearchBot is blocked on example-outfitter.com.',
    );
    expect(v.header.host).toBe(HOST);
  });
});
