// @vitest-environment jsdom
/**
 * Issue #515 (UI-3): the live fix page is one path, says the plain explanation first with the
 * technical detail folded, offers no "not available yet" beside a live Retest, shows a proof preview
 * before any retest, and counts pages as the rest of the audit does.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  fixCardsPreview,
  type FixCardState,
} from '../../app/(v2-preview)/v2-preview/_preview/fix-cards';
import { findCheck, fixesAsOf, fixture } from '../../lib/v2/fixtures';
import { CHECKS } from '../../lib/v2/recordings';
import { fixView } from '../../lib/v2/view/fix';
import { fixProofPreview } from '../../lib/v2/view/fix-proof-card';
import { fixTicket } from '../../lib/v2/view/fix-ticket';
import { resultView } from '../../lib/v2/view/result';
import { count } from '../../lib/v2/words';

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

const draw = (state: FixCardState, over: Partial<Parameters<typeof FixScreen>[0]> = {}) => {
  const preview = fixCardsPreview(state);
  act(() => root.render(<FixScreen {...preview} {...over} />));
  return preview;
};
const steps = () =>
  [...host.querySelectorAll('[data-v2-fix-step]')].map((e) => e.getAttribute('data-v2-fix-step'));
const step = (name: string) => host.querySelector(`[data-v2-fix-step="${name}"]`)!;

describe('one path', () => {
  it('packet, send, mark done, retest, proof, in one list and each once', () => {
    draw('open');
    expect(steps()).toEqual(['packet', 'send', 'done', 'retest', 'proof']);
    expect(host.querySelectorAll('[data-v2-fix-path]')).toHaveLength(1);
    // One form mails the developer, even where the page also passes the packet card's own.
    const { ticket } = fixCardsPreview('open');
    draw('open', { developer: ticket!.send });
    expect(host.querySelectorAll('form[action$="/email-developer"]')).toHaveLength(1);
    expect(host.querySelectorAll('[data-v2-retest]')).toHaveLength(1);
  });

  it('while the marked fix waits for its re-check, the Retest step says so and has no button', () => {
    const { proof } = fixCardsPreview('reopened');
    draw('open', { proof: { card: { ...proof.card!, outcome: 'pending' }, retest: null } });
    expect(step('retest').querySelector('button')).toBeNull();
    expect(step('retest').textContent).toContain(
      'Retest is offered again once a re-check answers.',
    );
  });
});

describe('the ticket’s Retest line', () => {
  it('is a link to the Retest step where Retest is live, on the page and in the copied ticket', () => {
    const { ticket } = draw('open');
    expect(step('retest').querySelector('[data-v2-retest] button')).not.toBeNull();
    expect(host.textContent).not.toContain('not available yet');
    expect(ticket!.data.markdown).not.toContain('not available yet');
    const link = [...step('send').querySelectorAll('a')].find((a) => a.textContent === 'Retest')!;
    expect(host.querySelector(link.getAttribute('href')!)).toBe(step('retest'));
  });
});

describe('plain words first', () => {
  it('leads with the summary; the packet and the ticket are in closed folds', () => {
    const { data, ticket } = draw('open');
    const summary = ticket!.data.summary.text;
    const lede = data.head.lede[0]!;
    // CodeSpans draws the text between backticks without them.
    const technical = lede.replaceAll('`', '');
    const text = host.textContent!;
    expect(text).toContain(technical);
    expect(text.indexOf(summary)).toBeGreaterThan(-1);
    expect(text.indexOf(summary)).toBeLessThan(text.indexOf(technical));
    const folds = [...host.querySelectorAll('details[data-v2-technical]')];
    expect(folds).toHaveLength(2);
    for (const f of folds) expect(f.hasAttribute('open')).toBe(false);
    expect(folds[0]!.textContent).toContain(technical);
    for (const block of host.querySelectorAll('pre, code')) {
      expect(block.closest('details[data-v2-technical]'), block.textContent!).not.toBeNull();
    }
  });
});

describe('the proof preview', () => {
  it('stands before any retest, claims nothing, and gives way to the proof card', () => {
    draw('open');
    const preview = step('proof').querySelector('[data-v2-fix-proof-preview]')!;
    expect(preview.textContent).toContain('Nothing is proven yet.');
    expect(preview.textContent).toContain('Shown after the retest');
    expect(preview.textContent).not.toMatch(/Resolved|passed/);
    draw('reopened');
    expect(host.querySelector('[data-v2-fix-proof-preview]')).toBeNull();
    expect(step('proof').querySelector('[data-v2-fix-proof-card]')).not.toBeNull();
  });
});

describe('page counts', () => {
  /** The bad site's first audit with `gone` of its pages answering 404. */
  const dataset = (gone: number) => {
    const d = structuredClone(fixture('bad-site'));
    const own = d.page_results.filter((p) => p.check_id === CHECKS.badFirstAudit);
    own.forEach((p, i) => {
      if (i >= own.length - gone) p.status_code = 404;
    });
    return d;
  };

  it.each([0, 2])('the crawl’s are the overview’s, with %i addresses not found', (gone) => {
    const d = dataset(gone);
    const check = findCheck(d, CHECKS.badFirstAudit);
    const { crawledLine } = resultView(d, check.id, { map: null });
    const line = fixTicket(d, check.id, fixesAsOf(d, check)[0]!.id)!.summary.coverageLine;
    const numbers = (s: string) => s.match(/\d[\d,]*/g);
    expect(numbers(line)).toEqual(numbers(crawledLine.split(';')[0]!));
    expect(numbers(line)![0]).toBe(count(check.coverage!.pages_crawled - gone));
  });

  it('every fix’s affected pages are one number in the tile, the ticket and the preview', () => {
    const d = dataset(0);
    const check = findCheck(d, CHECKS.badFirstAudit);
    let compared = 0;
    for (const f of fixesAsOf(d, check)) {
      const tile = fixView(d, check.id, f.id, { plan: 'pro' }).head.tiles.find(
        (t) => t.label === 'Pages affected',
      );
      if (!tile) continue;
      compared += 1;
      expect(tile.value).toBe(count(f.affected_pages));
      const ticket = fixTicket(d, check.id, f.id)!.ticket;
      expect(ticket.affected.line.split(' ')[0], f.title).toBe(tile.value);
      expect(fixProofPreview(d, check, f.id)!.before.value, f.title).toMatch(
        new RegExp(`^${tile.value} pages? affected$`),
      );
    }
    expect(compared).toBeGreaterThan(1);
  });

  it('the proof card says the tile’s number', () => {
    for (const state of ['resolved', 'reopened'] as const) {
      const { data, proof } = fixCardsPreview(state);
      const tile = data.head.tiles.find((t) => t.label === 'Pages affected')!.value;
      const { before, after } = proof.card!;
      const said = state === 'resolved' ? before.value : after!.value;
      expect(said.split(' ')[0], state).toBe(tile);
    }
  });
});
