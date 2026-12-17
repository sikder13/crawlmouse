// @vitest-environment jsdom
/**
 * S-10 / S-12: FixScreen mounts TicketCard on live open fixes so clicking "Open ticket" from the
 * overview lands on the client summary + developer ticket, Copy as Markdown fires `ticket_copied`,
 * Send by email is live inside `LiveActions`, and the Free 3-ticket cap hides the send form.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { findCheck, fixesAsOf, fixture } from '../../lib/v2/fixtures';
import { isFreeFix } from '../../lib/v2/view/free-fixes';
import { CHECKS } from '../../lib/v2/recordings';
import { fixView } from '../../lib/v2/view/fix';
import { fixTicket } from '../../lib/v2/view/fix-ticket';
import { emailDeveloperAction } from '../../lib/v2/view/account-actions';
import { TICKET_COPY } from '../../lib/v2/copy/ticket';

const ph = vi.hoisted(() => ({
  captured: [] as { event: string; properties: Record<string, unknown> | undefined }[],
}));
vi.mock('posthog-js', () => ({
  default: {
    capture: (event: string, properties?: Record<string, unknown>) =>
      ph.captured.push({ event, properties }),
  },
}));

const { FixScreen } = await import('../../components/v2/screens/fix/FixScreen');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const DATASET = fixture('bad-site');
const CHECK_ID = CHECKS.badFirstAudit;
const CHECK = findCheck(DATASET, CHECK_ID);
const SEEN = fixesAsOf(DATASET, CHECK);
const OPEN_FIX = SEEN.find((f) => isFreeFix(DATASET, CHECK, f))!;
const LOCKED_FIX = SEEN.find((f) => !isFreeFix(DATASET, CHECK, f))!;
const TICKET_DATA = fixTicket(DATASET, CHECK_ID, OPEN_FIX.id)!;

let root: Root;
let host: HTMLDivElement;
let written: string[];

beforeEach(() => {
  ph.captured.length = 0;
  written = [];
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: async (t: string) => void written.push(t) },
  });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('FixScreen with S-10 TicketCard mounted', () => {
  it('renders the client summary + developer ticket, copies Markdown and fires ticket_copied', async () => {
    const view = fixView(DATASET, CHECK_ID, OPEN_FIX.id, { plan: 'free' });
    const event = {
      finding_type: OPEN_FIX.type,
      surface: 'result' as const,
      plan: 'free' as const,
    };
    act(() =>
      root.render(
        <FixScreen
          data={view}
          ticket={{
            data: TICKET_DATA,
            event,
            send: emailDeveloperAction(OPEN_FIX.id, TICKET_COPY.actions.send, view.head.title),
            href: null,
            remaining: TICKET_COPY.remaining(2, 3),
          }}
        />,
      ),
    );

    const card = host.querySelector('[data-v2-fix-ticket]')!;
    expect(card).not.toBeNull();
    expect(card.textContent).toContain(TICKET_COPY.headings.summary);
    expect(card.textContent).toContain(TICKET_COPY.headings.ticket);
    expect(card.textContent).toContain(TICKET_DATA.summary.text);
    expect(card.textContent).toContain('2 of 3 tickets left on Free.');
    // Send form is wired to the email-developer route.
    const form = card.querySelector('form')!;
    expect(form.getAttribute('action')).toBe(`/api/fixes/${OPEN_FIX.id}/email-developer`);
    // Adds no second orange (primary) button.
    expect(card.querySelectorAll('[data-v2-primary]')).toHaveLength(0);

    const copyBtn = [...card.querySelectorAll('button')].find(
      (b) => b.textContent === TICKET_COPY.actions.copy,
    )!;
    await act(async () => {
      copyBtn.click();
      await Promise.resolve();
    });

    expect(written).toEqual([TICKET_DATA.markdown]);
    expect(ph.captured.filter((c) => c.event === 'ticket_copied')).toEqual([
      { event: 'ticket_copied', properties: event },
    ]);
  });

  it('hides the send form and shows the spent counter when Free tickets are used up', () => {
    const view = fixView(DATASET, CHECK_ID, OPEN_FIX.id, { plan: 'free' });
    act(() =>
      root.render(
        <FixScreen
          data={view}
          ticket={{
            data: TICKET_DATA,
            event: { finding_type: OPEN_FIX.type, surface: 'result', plan: 'free' },
            send: null,
            href: null,
            remaining: TICKET_COPY.remaining(0, 3),
          }}
        />,
      ),
    );

    const card = host.querySelector('[data-v2-fix-ticket]')!;
    expect(card.querySelector('form')).toBeNull();
    expect(card.textContent).toContain('All 3 tickets on Free are used.');
  });

  it('never mounts TicketCard on a locked fix', () => {
    const lockedView = fixView(DATASET, CHECK_ID, LOCKED_FIX.id, { plan: 'free' });
    expect(lockedView.kind).toBe('locked');
    act(() =>
      root.render(
        <FixScreen
          data={lockedView}
          ticket={{
            data: TICKET_DATA,
            event: { finding_type: LOCKED_FIX.type, surface: 'result', plan: 'free' },
            send: null,
            href: null,
            remaining: null,
          }}
        />,
      ),
    );

    expect(host.querySelector('[data-v2-fix-ticket]')).toBeNull();
  });
});
