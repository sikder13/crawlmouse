// @vitest-environment jsdom
/**
 * S-10: the ticket card's actions. Copy as Markdown hands over the whole ticket and sends one
 * `ticket_copied`, read here as posthog-js's `capture` receives it; send by email is the
 * email-developer form; the ticket link opens the ticket.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ph = vi.hoisted(() => ({
  captured: [] as { event: string; properties: Record<string, unknown> | undefined }[],
}));
vi.mock('posthog-js', () => ({
  default: {
    capture: (event: string, properties?: Record<string, unknown>) =>
      ph.captured.push({ event, properties }),
  },
}));

const { TicketCard } = await import('./TicketCard');
const { LiveActions } = await import('../account/LiveActions');
const { findingTicket } = await import('../../../../lib/v2/view/ticket');
const { emailDeveloperAction } = await import('../../../../lib/v2/view/account-actions');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const FIX = '0f8fad5b-d9cb-469f-a165-70867728950e';
const DATA = findingTicket({
  type: 'missing_schema_description',
  confidence: 'confirmed',
  affected: 483,
  evaluated: 591,
  kind: 'product',
  template: '/products/*',
  example: '/products/6-panel-thicket-hat',
  passing: '/products/organic-cotton-tee',
  coverage: { crawled: 1300, discovered: 3993 },
  retestHref: null,
});
const EVENT = {
  finding_type: 'missing_schema_description',
  surface: 'result',
  plan: 'free',
} as const;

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

const render = (send = true, href: string | null = `/tickets/${FIX}`) =>
  act(() =>
    root.render(
      <LiveActions>
        <TicketCard
          data={DATA}
          event={EVENT}
          send={send ? emailDeveloperAction(FIX, 'Send by email', 'Ticket') : null}
          href={href}
          remaining={send ? null : 'All 3 tickets on Free are used.'}
        />
      </LiveActions>,
    ),
  );
const button = (label: string) =>
  [...host.querySelectorAll('button')].find((b) => b.textContent?.startsWith(label))!;
const click = async (b: HTMLElement) => {
  await act(async () => {
    b.click();
    await Promise.resolve();
  });
};
const copies = () => ph.captured.filter((c) => c.event === 'ticket_copied');

describe('TicketCard', () => {
  it('shows the summary and the ticket', () => {
    render();
    expect(host.textContent).toContain(DATA.summary.text);
    expect(host.textContent).toContain('Change only what is confirmed');
    expect(host.textContent).toContain('483 of 591 product pages evaluated');
  });

  it('copies the Markdown and sends one ticket_copied, with no ticket text or URL', async () => {
    render();
    await click(button('Copy as Markdown'));
    expect(written).toEqual([DATA.markdown]);
    expect(copies()).toEqual([{ event: 'ticket_copied', properties: EVENT }]);
    expect(JSON.stringify(copies())).not.toMatch(/products|Reproduce|https?:|@/);
    expect(host.querySelector('[role="status"]')?.textContent).toBe('Copied');
  });

  it('sends ticket_copied once per copy', async () => {
    render();
    await click(button('Copy as Markdown'));
    await click(button('Copy as Markdown'));
    expect(copies()).toHaveLength(2);
  });

  it('a copy the browser refuses sends nothing and says so', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async () => {
          throw new Error('denied');
        },
      },
    });
    render();
    await click(button('Copy as Markdown'));
    expect(copies()).toEqual([]);
    expect(host.querySelector('[role="status"]')?.textContent).toMatch(/did not allow copying/);
  });

  it('send by email is the email-developer form with an address field', () => {
    render();
    const form = host.querySelector('form')!;
    expect(form.getAttribute('action')).toBe(`/api/fixes/${FIX}/email-developer`);
    expect(form.getAttribute('method')).toBe('post');
    expect(form.querySelector('input[type="email"][name="email"]')).not.toBeNull();
    expect(form.querySelector('button[type="submit"]')?.textContent).toContain('Send by email');
  });

  it('with the plan’s tickets spent: no form, the counter instead', () => {
    render(false);
    expect(host.querySelector('form')).toBeNull();
    expect(host.textContent).toContain('All 3 tickets on Free are used.');
  });

  it('links to the ticket', () => {
    render();
    const link = [...host.querySelectorAll('a')].find((a) => a.textContent === 'Open the ticket');
    expect(link?.getAttribute('href')).toBe(`/tickets/${FIX}`);
  });

  it('without a ticket page, no link', () => {
    render(true, null);
    expect(host.textContent).not.toContain('Open the ticket');
  });
});
