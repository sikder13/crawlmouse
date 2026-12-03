// @vitest-environment jsdom
/** app/audit/[id]/error.tsx: an audit page whose reads stalled says so and offers to try again. */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/sentry-lazy', () => ({ reportToSentry: vi.fn(async () => undefined) }));

import AuditError from './error';
import { AUDIT_ERROR_LINE, AUDIT_ERROR_TITLE } from './_lib/failure-copy';
import { reportToSentry } from '@/lib/sentry-lazy';

describe('the audit error state', () => {
  it('says what happened, reports it, and its one button tries again', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const reset = vi.fn();
    const error = new Error(
      'supabase read timed out: /rest/v1/link_edges (2 attempts of 10000 ms)',
    );
    const root = createRoot(host);
    act(() => root.render(<AuditError error={error} reset={reset} />));
    expect(host.querySelector('h1')?.textContent).toBe(AUDIT_ERROR_TITLE);
    expect(host.textContent).toContain(AUDIT_ERROR_LINE);
    // The error's own words, which name a table, are not shown.
    expect(host.textContent).not.toContain('link_edges');
    expect(reportToSentry).toHaveBeenCalledWith(error);
    const buttons = host.querySelectorAll('button');
    expect([...buttons].map((b) => b.textContent)).toEqual(['Try again']);
    act(() => buttons[0]!.click());
    expect(reset).toHaveBeenCalledTimes(1);
    act(() => root.unmount());
  });
});
