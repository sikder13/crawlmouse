// @vitest-environment jsdom
/**
 * S-10 / S-14: the fix-cards preview, which tests/visual/fix-cards.spec.ts snapshots and clicks.
 * Each `?state=` mounts the card the spec opens, built from the bad-site fixture by the live page's
 * view builders, in the state its name says.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FIX_CARD_STATES,
  fixCardState,
  fixCardsPreview,
  type FixCardState,
} from '../../app/(v2-preview)/v2-preview/_preview/fix-cards';

vi.mock('posthog-js', () => ({ default: { capture: () => undefined } }));

const { FixScreen } = await import('../../components/v2/screens/fix/FixScreen');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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
});

const draw = (state: FixCardState) => {
  const { data, ticket, proof } = fixCardsPreview(state);
  act(() => root.render(<FixScreen data={data} ticket={ticket} proof={proof} />));
};

describe('fixCardState', () => {
  it('reads each state and falls back to resolved', () => {
    for (const s of FIX_CARD_STATES) expect(fixCardState(s)).toBe(s);
    expect(fixCardState(undefined)).toBe('resolved');
    expect(fixCardState('nope')).toBe('resolved');
    expect(fixCardState(['locked', 'open'])).toBe('locked');
  });
});

describe('the fix-cards preview', () => {
  it('open: the ticket card and the Retest card, posting to the fix’s retest route', () => {
    draw('open');
    const ticket = host.querySelector('[data-v2-fix-ticket]');
    expect(ticket).not.toBeNull();
    expect(
      [...ticket!.querySelectorAll('button')].some((b) => b.textContent === 'Copy as Markdown'),
    ).toBe(true);
    const retest = host.querySelector('[data-v2-fix-retest] [data-v2-retest]');
    expect(retest?.querySelector('button')?.textContent).toBe('Retest');
    const { proof } = fixCardsPreview('open');
    expect(proof.retest?.href).toMatch(/^\/api\/fixes\/[0-9a-f-]{36}\/retest$/);
    expect(host.querySelector('[data-v2-fix-proof-card]')).toBeNull();
  });

  it('resolved: a proof card a re-check confirmed, on Pro', () => {
    draw('resolved');
    const card = host.querySelector('[data-v2-fix-proof-card]')!;
    expect(card.getAttribute('data-v2-proof-outcome')).toBe('resolved');
    expect(card.textContent).toContain('Resolved: the re-check of');
    expect(host.querySelector('[data-v2-fix-ticket]')).toBeNull();
  });

  it('reopened: a proof card the re-check found again, never worded as resolved', () => {
    draw('reopened');
    const card = host.querySelector('[data-v2-fix-proof-card]')!;
    expect(card.getAttribute('data-v2-proof-outcome')).toBe('failed');
    expect(card.textContent).toContain('Not fixed yet: the re-check of');
    expect(card.textContent).not.toContain('Resolved:');
  });

  it('found-again: the audit before the re-check has its result, on the card and the status line', () => {
    draw('found-again');
    const card = host.querySelector('[data-v2-fix-proof-card]')!;
    expect(card.getAttribute('data-v2-proof-outcome')).toBe('failed');
    const at = /Not fixed yet: the re-check of (.+?) found it again\./.exec(card.textContent!)![1];
    expect(host.querySelector('[data-v2-fix-step="done"]')!.textContent).toContain(
      `Still open: the re-check of ${at} found it again.`,
    );
    expect(host.textContent).not.toContain('Nothing is proven yet');
  });

  it('locked: Free’s line for a second proven fix, and the plans link', () => {
    draw('locked');
    const card = host.querySelector('[data-v2-fix-proof-card]')!;
    expect(card.textContent).toContain(
      'Free shows 1 proof per site, and this site has 2 proven fixes.',
    );
    const link = [...card.querySelectorAll('a')].find((a) => a.textContent === 'See plans');
    expect(link?.getAttribute('href')).toBe('/pricing');
  });
});
