// @vitest-environment jsdom
/**
 * S-610: the retry button of an audit the site refused, against `POST /api/checks` with the route's
 * contract mocked: one press starts one new audit of the same site, and an existing limit's refusal is
 * shown and starts none.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { START_COPY } from '../home/start-check';
import { RetryAudit } from './RetryAudit';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const turnstile = vi.hoisted(() => ({ siteKey: undefined as string | undefined }));
vi.mock('@/lib/turnstile-client', () => ({
  turnstileEnabled: (key: string | undefined) => !!key,
  get TURNSTILE_SITE_KEY() {
    return turnstile.siteKey;
  },
}));
vi.mock('@/components/ui/Turnstile', () => ({
  Turnstile: ({ onToken }: { onToken: (t: string | null) => void }) => (
    <button type="button" data-testid="widget" onClick={() => onToken('tok-1')}>
      widget
    </button>
  ),
}));

const CHECK = '0b8c6f8e-3c55-4d1b-9a7a-2f0c4f9d6c11';
let root: Root | null = null;
let calls: { url: string; body: Record<string, unknown> }[];
let answers: Response[];
let went: string[];

beforeEach(() => {
  calls = [];
  answers = [];
  went = [];
  turnstile.siteKey = undefined;
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    calls.push({ url, body: JSON.parse(String(init.body)) as Record<string, unknown> });
    return answers.shift()!;
  });
  vi.stubGlobal('location', { ...window.location, assign: (u: string) => went.push(u) });
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
function mount() {
  const host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(<RetryAudit host="refuses.test" />));
  return host;
}
const press = (host: HTMLElement, selector = 'button') =>
  act(async () => {
    host.querySelector<HTMLButtonElement>(selector)!.click();
    await new Promise((r) => setTimeout(r, 0));
  });
const alertOf = (host: HTMLElement) => host.querySelector('[role="alert"]')!.textContent;

describe('the retry button of a refused audit', () => {
  it('starts one new audit of the same site and opens it', async () => {
    const host = mount();
    expect(calls).toEqual([]);
    answers.push(json(200, { checkId: CHECK }));
    await press(host);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      url: '/api/checks',
      body: { url: 'https://refuses.test' },
    });
    expect(went).toEqual([`/audit/${CHECK}`]);
    expect(alertOf(host)).toBe('');
  });

  it('a second press while the first is under way starts nothing', async () => {
    const host = mount();
    answers.push(json(200, { checkId: CHECK }));
    await act(async () => {
      const button = host.querySelector('button')!;
      button.click();
      button.click();
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(calls).toHaveLength(1);
  });

  it.each([
    ['domain_limit', 429, undefined, START_COPY.domain_limit],
    ['recently_checked', 409, 'This site was checked today.', 'This site was checked today.'],
  ])(
    'shows the refusal of an existing limit (%s) and starts nothing',
    async (code, status, error, said) => {
      const host = mount();
      answers.push(json(status, { code, error }));
      await press(host);
      expect(alertOf(host)).toBe(said);
      expect(calls).toHaveLength(1);
      expect(went).toEqual([]);
      expect(host.querySelector('button')!.disabled).toBe(false);
    },
  );

  it('asked for the person check, sends its token with the same request id', async () => {
    turnstile.siteKey = 'site-key';
    const host = mount();
    answers.push(json(429, { code: 'captcha_required' }), json(200, { checkId: CHECK }));
    await press(host);
    expect(went).toEqual([]);
    await press(host, '[data-testid="widget"]');
    expect(calls[1]!.body).toEqual({ ...calls[0]!.body, turnstileToken: 'tok-1' });
    expect(went).toEqual([`/audit/${CHECK}`]);
  });
});
