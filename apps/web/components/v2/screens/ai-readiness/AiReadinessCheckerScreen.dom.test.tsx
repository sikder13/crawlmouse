// @vitest-environment jsdom
/**
 * `/ai-readiness-checker` on v2 (issue #425), driven as a visitor would: the page-view event on
 * arrival, then the check's states through the page's own form against `POST /api/checks` (the
 * route mocked to its contract). Idle: the labelled field and the one orange button. Running: the
 * button keeps its label, is busy and disabled, and the start is announced. Result: the audit's
 * page opens. Error: the sentence is announced and focus returns to the field.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { START_COPY } from '../home/start-check';

vi.mock('next/navigation', async (actual) => ({
  ...(await actual<typeof import('next/navigation')>()),
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {}, prefetch: () => {} }),
  usePathname: () => '/ai-readiness-checker',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/lib/turnstile-client', () => ({
  turnstileEnabled: () => false,
  TURNSTILE_SITE_KEY: '',
}));
vi.mock('@/components/ui/Turnstile', () => ({ Turnstile: () => <i data-turnstile="" /> }));
const tracked = vi.hoisted(() => [] as string[]);
vi.mock('@/lib/analytics', () => ({
  track: (event: string) => tracked.push(event),
  identify: () => {},
  reset: () => {},
}));

const { AiReadinessCheckerScreen } = await import('./AiReadinessCheckerScreen');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const CHECK = '0b8c6f8e-3c55-4d1b-9a7a-2f0c4f9d6c11';
let root: Root;
let host: HTMLDivElement;
let went: string[];
let calls: { url: string; body: Record<string, unknown> }[];

beforeEach(() => {
  tracked.length = 0;
  went = [];
  calls = [];
  vi.stubGlobal('location', { ...window.location, assign: (u: string) => went.push(u) });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => root.render(<AiReadinessCheckerScreen />));
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** fetch answering with `answer` once `settle` is called; the request is recorded. */
function pending() {
  let settle!: (res: Response) => void;
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
    calls.push({ url, body: JSON.parse(String(init.body)) as Record<string, unknown> });
    return new Promise<Response>((resolve) => (settle = resolve));
  });
  return (res: Response) =>
    act(async () => {
      settle(res);
      await new Promise((r) => setTimeout(r, 0));
    });
}

const form = () => host.querySelector<HTMLFormElement>('form[aria-label="Start an audit"]')!;
const field = () => form().querySelector<HTMLInputElement>('input[name="url"]')!;
const button = () => form().querySelector<HTMLButtonElement>('button[type="submit"]')!;
const words = (el: Element | null) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

async function submit(typed: string) {
  field().value = typed;
  await act(async () => {
    form().dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 0));
  });
}

describe('the AI readiness checker on v2', () => {
  it('idle: sends the page-view event, and draws a labelled field and the one orange button', () => {
    expect(tracked).toContain('landing-view');
    expect(host.querySelectorAll('form')).toHaveLength(1);
    expect(field().labels?.length ?? 0).toBeGreaterThan(0);
    expect(words(button())).toBe('Start the audit');
    expect(button().disabled).toBe(false);
    expect(button().hasAttribute('aria-busy')).toBe(false);
    expect(host.querySelectorAll('[data-v2-primary]')).toHaveLength(1);
    expect(button().hasAttribute('data-v2-primary')).toBe(true);
  });

  it('running: the button keeps its label, is busy and disabled; the start is announced', async () => {
    const settle = pending();
    await submit('example.com');
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('/api/checks');
    expect(Object.keys(calls[0]!.body).sort()).toEqual(['requestId', 'url']);
    expect(calls[0]!.body.url).toBe('https://example.com');
    expect(words(button())).toBe('Start the audit');
    expect(button().getAttribute('aria-busy')).toBe('true');
    expect(button().disabled).toBe(true);
    expect(words(form().querySelector('[role="status"]'))).toBe(
      'Starting the audit of example.com…',
    );
    await settle(json(200, { checkId: CHECK }));
  });

  it('result: the audit’s page opens on the answer', async () => {
    const settle = pending();
    await submit('example.com');
    await settle(json(200, { checkId: CHECK }));
    expect(went).toEqual([`/audit/${CHECK}`]);
  });

  it('error: the refusal is announced, the button is free again, and focus is on the field', async () => {
    const settle = pending();
    await submit('example.com');
    await settle(json(503, { code: 'capacity' }));
    expect(words(form().querySelector('[role="alert"]'))).toBe(START_COPY.capacity);
    expect(button().disabled).toBe(false);
    expect(button().hasAttribute('aria-busy')).toBe(false);
    expect(document.activeElement).toBe(field());
    expect(went).toEqual([]);
  });

  it('error before any request: an address that is not a public site is refused in place', async () => {
    pending();
    await submit('10.0.0.1');
    expect(calls).toEqual([]);
    expect(words(form().querySelector('[role="alert"]'))).not.toBe('');
    expect(document.activeElement).toBe(field());
  });
});
