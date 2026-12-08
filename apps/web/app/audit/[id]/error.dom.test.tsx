// @vitest-environment jsdom
/** app/audit/[id]/error.tsx: an audit page whose reads stalled says so and offers to try again. */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';

const EVENT = '4f0b6c1d2e3a4b5c6d7e8f9a0b1c2d3e';
const PATH = '/audit/0b0e7a52-5f0b-4b53-9c0e-0d4a3a1f2c11/overview';

vi.mock('@/lib/sentry-lazy', () => ({ reportToSentry: vi.fn(async () => EVENT) }));
const refresh = vi.fn();
vi.mock('next/navigation', () => ({ usePathname: () => PATH, useRouter: () => ({ refresh }) }));

import AuditError from './error';
import { reportToSentry } from '@/lib/sentry-lazy';
import { supportMailto } from '../../../lib/v2/support/mailto';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

async function mount(error: Error & { digest?: string }, reset = vi.fn()) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => root.render(<AuditError error={error} reset={reset} />));
  return { host, root, reset };
}

describe('the audit error state', () => {
  it('says what happened, reports it, and its one button tries again', async () => {
    const error = new Error(
      'supabase read timed out: /rest/v1/link_edges (2 attempts of 10000 ms)',
    );
    const { host, root, reset } = await mount(error);
    // D2's v2-404.html, screen 3, word for word.
    expect(host.querySelector('h1')?.textContent).toBe('This page did not load in time.');
    expect(host.textContent).toContain(
      'Reading this audit took longer than it should, so we stopped rather than keep you waiting. Nothing about the audit changed.',
    );
    // The error's own words, which name a table, are not shown.
    expect(host.textContent).not.toContain('link_edges');
    expect(reportToSentry).toHaveBeenCalledWith(error);
    const retry = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Try again')!;
    expect(host.querySelectorAll('main button')).toHaveLength(1);
    expect(retry.hasAttribute('data-v2-primary')).toBe(true);
    refresh.mockClear();
    await act(async () => retry.click());
    // A reset alone re-renders the payload the browser holds, which threw: the route is read again.
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(reset).toHaveBeenCalledTimes(1);
    act(() => root.unmount());
  });

  it('links support with the page, the reference and the server’s digest', async () => {
    const error = Object.assign(new Error('boom'), { digest: '2384917703' });
    const { host, root } = await mount(error);
    const link = [...host.querySelectorAll('a')].find((a) => a.textContent === 'Email support')!;
    expect(link.getAttribute('href')).toBe(
      supportMailto({ topic: 'error', path: PATH, eventId: EVENT, digest: '2384917703' }),
    );
    expect(decodeURIComponent(link.getAttribute('href')!)).toContain(`Page: ${PATH}`);
    act(() => root.unmount());
  });

  it('says where it happened, that nothing was lost, and what to do next', async () => {
    const { host, root } = await mount(new Error('boom'));
    const card = host.querySelector('section[aria-labelledby]')!;
    expect(card.querySelector('h2')!.textContent).toBe('What happened');
    const rows = [...card.querySelectorAll('dt')].map((d) => [
      d.textContent,
      d.nextElementSibling!.textContent,
    ]);
    expect(rows).toEqual([
      ['Where', 'Reading the stored result. Your site was not contacted.'],
      ['What was lost', 'Nothing. The audit and its result are as they were.'],
      ['If it happens again', 'Email support: the message already carries this page’s address.'],
    ]);
    act(() => root.unmount());
  });

  it('keeps the public header, with its links and Log in, and the footer', async () => {
    const { host, root } = await mount(new Error('boom'));
    const header = host.querySelector('header')!;
    const names = [...header.querySelectorAll('a, button')].map((e) => e.textContent?.trim());
    expect(names).toEqual(expect.arrayContaining(['Pricing', 'Log in']));
    expect(host.querySelector('footer')).not.toBeNull();
    expect(host.querySelector('footer a[href="/privacy"]')).not.toBeNull();
    act(() => root.unmount());
  });
});
