// @vitest-environment jsdom
/**
 * Journey 6c (CTO note 021): on the fix page, Mark done says what happened. A mark that stands draws
 * the page again from the data (a reload); a refusal says why beside the button, which stays.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { action } from '../../../../lib/v2/view/account-actions';
import { LiveActions } from '../account/LiveActions';

const nav = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock('posthog-js', () => ({
  default: { __loaded: false, has_opted_out_capturing: () => true, capture: vi.fn() },
}));

const { MarkDone, MARK_REFUSED } = await import('./MarkDone');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const FIX = '0f8fad5b-d9cb-469f-a165-70867728950e';
const mark = action('markDone', 'Mark done', { id: FIX }, { context: 'fix 1' });
let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  nav.refresh.mockClear();
  vi.stubGlobal('location', { ...window.location, reload: nav.refresh });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

async function click(status: number) {
  const fetch = vi.fn(async () => ({ ok: status < 300, status }) as Response);
  vi.stubGlobal('fetch', fetch);
  act(() =>
    root.render(
      <LiveActions>
        <MarkDone action={mark} fixType="orphan_pages" inPlace />
      </LiveActions>,
    ),
  );
  await act(async () => host.querySelector('button')!.click());
  await act(async () => new Promise((r) => setTimeout(r, 0)));
  return fetch;
}

describe('Mark done on the fix page (journey 6c)', () => {
  it('sends the mark as JSON and draws the page again when it stands', async () => {
    const fetch = await click(200);
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain(`/api/fixes/${FIX}/done`);
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>)['content-type']).toBe('application/json');
    expect(nav.refresh).toHaveBeenCalledTimes(1);
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });

  it.each([401, 402, 409, 503])(
    'on %i says why, keeps the button, and draws nothing new',
    async (s) => {
      await click(s);
      expect(host.querySelector('[role="alert"]')?.textContent?.trim()).toBe(MARK_REFUSED[s]);
      expect(host.querySelector('button')).not.toBeNull();
      expect(nav.refresh).not.toHaveBeenCalled();
    },
  );

  it('on an unknown failure says it could not be marked', async () => {
    await click(500);
    expect(host.querySelector('[role="alert"]')?.textContent?.trim()).toBe(
      'It could not be marked done. Try again.',
    );
  });
});
