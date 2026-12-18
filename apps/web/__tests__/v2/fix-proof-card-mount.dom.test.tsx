// @vitest-environment jsdom
/**
 * S-14: the live fix page mounts the fix proof card and the Retest button. The card says resolved
 * only for a confirmed fix, lists passed, failed and unavailable pages apart with counts, and on
 * Free shows the plan's line for a proof past the site's one. Retest posts to the fix's retest
 * route and says what happened, including Free's one-proof limit. A preview (no proof passed)
 * draws neither.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { findCheck, fixesAsOf, fixture } from '../../lib/v2/fixtures';
import { isFreeFix } from '../../lib/v2/view/free-fixes';
import { CHECKS } from '../../lib/v2/recordings';
import { fixView } from '../../lib/v2/view/fix';
import { FIX_PROOF_CARD_COPY as C, type FixProofCardView } from '../../lib/v2/view/fix-proof-card';

vi.mock('posthog-js', () => ({ default: { capture: () => undefined } }));

const { FixScreen } = await import('../../components/v2/screens/fix/FixScreen');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const DATASET = fixture('bad-site');
const CHECK_ID = CHECKS.badFirstAudit;
const CHECK = findCheck(DATASET, CHECK_ID);
const OPEN_FIX = fixesAsOf(DATASET, CHECK).find((f) => isFreeFix(DATASET, CHECK, f))!;
const VIEW = fixView(DATASET, CHECK_ID, OPEN_FIX.id, { plan: 'pro' });

const card = (over: Partial<FixProofCardView> = {}): FixProofCardView => ({
  fixId: OPEN_FIX.id,
  title: C.title,
  outcome: 'resolved',
  outcomeLine: C.resolved('18 Dec, 02:04 UTC'),
  rule: 'Link the orphan pages',
  where: 'https://example-outfitter.com/products/a',
  before: { at: '25 Oct, 02:34 UTC', value: '3 pages affected' },
  after: { at: '18 Dec, 02:04 UTC', value: C.noneStill },
  counts: { passed: 1, failed: 1, unavailable: 1 },
  pages: [
    { url: 'https://example-outfitter.com/products/a', outcome: 'passed', note: C.cleared },
    { url: 'https://example-outfitter.com/products/b', outcome: 'failed', note: C.stillThere },
    {
      url: 'https://example-outfitter.com/products/c',
      outcome: 'unavailable',
      note: C.pageGone(404),
    },
  ],
  more: 0,
  locked: null,
  ...over,
});

const offer = {
  href: `/api/fixes/${OPEN_FIX.id}/retest`,
  label: C.retestAgain,
  hint: C.retestHint,
};

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const draw = (proof: Parameters<typeof FixScreen>[0]['proof']) =>
  act(() => root.render(<FixScreen data={VIEW} proof={proof} />));

describe('FixScreen, the fix proof card (S-14)', () => {
  it('draws no card and no Retest when the page passes no proof (a preview)', () => {
    draw(undefined);
    expect(host.querySelector('[data-v2-fix-proof-card]')).toBeNull();
    expect(host.querySelector('[data-v2-retest]')).toBeNull();
  });

  it('a confirmed fix: resolved, before and after with times, and the three lists with counts', () => {
    draw({ card: card(), retest: offer });
    const el = host.querySelector('[data-v2-fix-proof-card]')!;
    expect(el.getAttribute('data-v2-proof-outcome')).toBe('resolved');
    expect(el.textContent).toContain(
      'Resolved: the re-check of 18 Dec, 02:04 UTC confirmed the fix.',
    );
    expect(el.textContent).toContain('25 Oct, 02:34 UTC · 3 pages affected');
    expect(el.textContent).toContain('Retested pages: 1 passed · 1 failed · 1 unavailable');
    for (const k of ['passed', 'failed', 'unavailable']) {
      expect(el.querySelector(`[data-v2-proof-list="${k}"]`)!.querySelectorAll('li')).toHaveLength(
        1,
      );
    }
    expect(el.querySelector('[data-v2-retest]')).not.toBeNull();
    expect(el.closest('[data-v2-addition]')).not.toBeNull();
  });

  it('a failed retest is never worded as resolved', () => {
    draw({
      card: card({ outcome: 'failed', outcomeLine: C.failed('18 Dec, 02:04 UTC') }),
      retest: offer,
    });
    const el = host.querySelector('[data-v2-fix-proof-card]')!;
    expect(el.textContent).toContain('Not fixed yet');
    expect(el.textContent).not.toContain('Resolved:');
  });

  it('Free, a proof past the site’s one: the plan’s line and the plans link, no evidence', () => {
    draw({
      card: card({
        locked: { line: C.locked(1, 2), action: { label: C.upgrade, href: '/pricing' } },
      }),
      retest: null,
    });
    const el = host.querySelector('[data-v2-fix-proof-card]')!;
    expect(el.textContent).toContain('Free shows 1 proof per site');
    expect(el.querySelector('a[href="/pricing"]')).not.toBeNull();
    expect(el.textContent).not.toContain('products/a');
  });

  it('an open fix with no card offers Retest, which posts to the retest route and says it started', async () => {
    const fetchMock = vi.fn(async () =>
      Response.json({
        status: 'retest_started',
        marked: true,
        recheck: { queued: true, created: true },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    draw({ card: null, retest: { ...offer, label: C.retest } });
    const wrap = host.querySelector('[data-v2-fix-retest] [data-v2-retest]')!;
    const button = wrap.querySelector('button')!;
    expect(button.textContent).toContain('Retest');
    await act(async () => {
      button.click();
    });
    expect(fetchMock).toHaveBeenCalledWith(offer.href, expect.objectContaining({ method: 'POST' }));
    expect(wrap.textContent).toContain('Retest started.');
  });

  it('Free past its one proof: the button says the limit', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({ code: 'upgrade_required', gate: 'fixProofs' }, { status: 402 }),
      ),
    );
    draw({ card: null, retest: { ...offer, label: C.retest } });
    const wrap = host.querySelector('[data-v2-retest]')!;
    await act(async () => {
      wrap.querySelector('button')!.click();
    });
    expect(wrap.textContent).toContain('Free includes 1 proof per site');
  });

  it('Retest’s status region is in the page before the click, and focus lands on it once the button goes', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({
          status: 'retest_started',
          marked: true,
          recheck: { queued: true, created: true },
        }),
      ),
    );
    draw({ card: null, retest: { ...offer, label: C.retest } });
    const wrap = host.querySelector('[data-v2-retest]')!;
    const region = wrap.querySelector('[role="status"]');
    expect(region).not.toBeNull();
    expect(region!.textContent).toBe('');
    const button = wrap.querySelector('button')!;
    button.focus();
    await act(async () => {
      button.click();
    });
    expect(wrap.querySelector('button')).toBeNull();
    expect(wrap.querySelector('[role="status"]')).toBe(region);
    expect(region!.textContent).toContain('Retest started.');
    expect(document.activeElement).toBe(region);
  });

  it('a refused Retest keeps the button, and focus with it', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({ code: 'upgrade_required', gate: 'fixProofs' }, { status: 402 }),
      ),
    );
    draw({ card: null, retest: { ...offer, label: C.retest } });
    const wrap = host.querySelector('[data-v2-retest]')!;
    const region = wrap.querySelector('[role="status"]');
    await act(async () => {
      wrap.querySelector('button')!.click();
    });
    expect(wrap.querySelector('button')).not.toBeNull();
    expect(wrap.querySelector('[role="status"]')).toBe(region);
    expect(document.activeElement).not.toBe(region);
  });
});
