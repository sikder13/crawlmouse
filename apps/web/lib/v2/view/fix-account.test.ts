/**
 * The signed-in fix page (d1/research/v2-fix.html): which of its screens a fix is on, from the fix's
 * events and its re-check, and the head each screen opens with. The fixture holds the design's
 * story: Fix 2 marked done 20:02 UTC, re-checked by check 0004 (queued 20:02:10, finished 20:04),
 * reopened 20:04:30; Fix 4 is ranked 6th, past Free's three.
 */
import { describe, expect, it } from 'vitest';
import {
  freeChangeViewer,
  freeProvenDataset,
  freeProvenViewer,
  PROVEN_FIX_ID,
} from '../../../app/(v2-preview)/v2-preview/_preview/accounts';
import { fixture } from '../fixtures';
import { viewAt, type AccountDataset, type Viewer } from './account';
import { fixAccountView } from './fix-account';

const FIX = (n: number) => `f0000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
const at = (now: string): Viewer => ({ ...freeProvenViewer(), now });
const view = (d: AccountDataset, viewer: Viewer, n: number | string) =>
  fixAccountView(viewAt(d, viewer), typeof n === 'number' ? FIX(n) : n);

describe('the fix page’s screen, from the fix’s events and its re-check', () => {
  it('an open fix Free opens: its title, Mark done, and where it was found', () => {
    const v = view(fixture('bad-site'), freeChangeViewer(), 0);
    expect(v.screen).toBe('open');
    expect(v.title).toBe('Remove the Claude-SearchBot block from robots.txt.');
    expect(v.crumb).toBe('example-outfitter.com · Fix 0 · found Fri 30 Oct 2026');
    expect(v.primary).toMatchObject({
      label: 'Mark done',
      method: 'post',
      href: `/api/fixes/${FIX(0)}/done`,
    });
  });

  it('a fix past Free’s three opens with Pro, and says its rank', () => {
    const v = view(fixture('bad-site'), freeChangeViewer(), 4);
    expect(v.screen).toBe('locked');
    expect(v.title).toBe('Fix 4 opens with Pro.');
    expect(v.body).toBe(
      'Free opens the 3 fixes with the largest effect; this one is ranked 6th. Its name and effort are here; the steps open with Pro.',
    );
    expect(v.primary?.label).toMatch(/Pro/);
  });

  it('marked done with its re-check running: re-checking, and how long it takes', () => {
    const v = view(fixture('bad-site'), at('2026-10-28T20:03:00Z'), 2);
    expect(v.screen).toBe('rechecking');
    expect(v.title).toMatch(
      /^Re-checking example-outfitter\.com for Fix 2\. About \d+ minutes?\.$/,
    );
    expect(v.primary).toBeNull();
  });

  it('reopened by its re-check: open again, with when it was marked and re-checked', () => {
    const v = view(fixture('bad-site'), at('2026-10-28T20:10:00Z'), 2);
    expect(v.screen).toBe('reopened');
    expect(v.title).toBe('Fix 2 is open again.');
    // The account's zone is America/New_York: 20:02 UTC is 16:02.
    expect(v.body).toBe(
      'You marked it done at 16:02; the re-check at 16:04 did not agree. The steps are below.',
    );
    expect(v.primary).toMatchObject({ label: 'Mark done' });
  });

  it('verified by its re-check on Free: fixed and proven, and back to Sites', () => {
    const v = view(freeProvenDataset(), freeProvenViewer(), PROVEN_FIX_ID);
    expect(v.screen).toBe('proven');
    expect(v.title).toBe('Fixed, and proven: let GPTBot and PerplexityBot through Cloudflare.');
    expect(v.body).toBe(
      'You marked it done at 15:58. The re-check at 16:04 found it fixed and closed it.',
    );
    expect(v.primary).toMatchObject({ label: 'Go to Sites', href: '/dashboard' });
  });

  it('a re-check that could not verify it: the mark is kept, and a check can be run now', () => {
    const d = fixture('bad-site');
    const reopened = d.fix_events.find((e) => e.fix_id === FIX(2) && e.kind === 'reopened')!;
    const data: AccountDataset = {
      ...d,
      fixes: d.fixes.map((f) =>
        f.id === FIX(2) ? { ...f, status: 'unable_to_verify', last_state: 'indeterminate' } : f,
      ),
      fix_events: d.fix_events.map((e) =>
        e === reopened && e.kind === 'reopened' ? { ...e, kind: 'unable_to_verify' as const } : e,
      ),
    };
    const v = view(data, at('2026-10-28T20:10:00Z'), 2);
    expect(v.screen).toBe('no_answer');
    expect(v.title).toBe('The re-check could not verify Fix 2.');
    expect(v.body).toMatch(
      /^Your mark is kept\. Run a check now, or the next monthly check confirms the fix or reopens it\.$/,
    );
    expect(v.primary).toMatchObject({ label: 'Run a check now', method: 'post' });
  });
});
