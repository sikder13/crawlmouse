// @vitest-environment jsdom
/**
 * The takedown form on the long-form template (lane L, D2's v2-longform.html): its four states,
 * driven through the form as a person would. Sending keeps the label and marks the button busy;
 * a refusal is announced with the server's sentence and the fields kept as typed; the sent card is
 * announced. The request is the one production sends.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/components/ui/Turnstile', () => ({ Turnstile: () => <i data-turnstile="" /> }));
vi.mock('@/lib/turnstile-client', () => ({
  turnstileEnabled: () => false,
  TURNSTILE_SITE_KEY: '',
}));

const { TakedownFormV2 } = await import('./TakedownFormV2');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

function type(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto =
    el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

const field = (id: string) => host.querySelector<HTMLInputElement>(`#${id}`)!;
const button = () => host.querySelector<HTMLButtonElement>('button[type="submit"]')!;
const words = (el: Element | null) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

async function fillAndSend() {
  act(() => {
    type(field('takedown-domain'), 'example-outfitter.com');
    type(field('takedown-email'), 'you@example-outfitter.com');
    type(field('takedown-reason'), 'This report is about my own site.');
  });
  await act(async () => {
    host
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
}

function pending() {
  let settle!: (res: Response) => void;
  const fetch = vi.fn(() => new Promise<Response>((resolve) => (settle = resolve)));
  vi.stubGlobal('fetch', fetch);
  return { fetch, settle: (res: Response) => act(async () => settle(res)) };
}

const answer = (status: number, body: unknown) =>
  ({ ok: status < 300, status, json: async () => body }) as Response;

describe('the takedown form, v2 look', () => {
  it('ready: three labelled fields and the button, nothing announced', () => {
    act(() => root.render(<TakedownFormV2 />));
    expect(words(host.querySelector('h1'))).toBe('Takedown request');
    expect(words(button())).toBe('Submit request');
    expect(button().disabled).toBe(false);
    expect(host.querySelector('[role="alert"], [role="status"]')).toBeNull();
  });

  it('sending: the button keeps its label, is busy and disabled, and shows a spinner', async () => {
    const { fetch, settle } = pending();
    act(() => root.render(<TakedownFormV2 />));
    await fillAndSend();
    expect(button().getAttribute('aria-busy')).toBe('true');
    expect(button().disabled).toBe(true);
    expect(words(button())).toBe('Submit request');
    expect(button().querySelector('[aria-hidden="true"]')).not.toBeNull();
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/takedown');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({
      domain: 'example-outfitter.com',
      requesterEmail: 'you@example-outfitter.com',
      reason: 'This report is about my own site.',
    });
    await settle(answer(200, {}));
  });

  it('refused: the server’s sentence in an announced panel, the fields kept as typed', async () => {
    const { settle } = pending();
    act(() => root.render(<TakedownFormV2 />));
    await fillAndSend();
    await settle(answer(404, { error: 'no_report_for_domain' }));
    const alert = host.querySelector('[role="alert"]')!;
    // The mark is hidden from a screen reader, which hears the sentence alone.
    expect(words(alert).replace(/^!/, '')).toBe(
      'We don’t have a public report for that domain, so there’s nothing to take down.',
    );
    expect(alert.querySelector('[aria-hidden="true"]')?.textContent).toBe('!');
    // Above the button, as D2 draws it.
    expect(alert.nextElementSibling).toBe(button());
    expect(field('takedown-domain').value).toBe('example-outfitter.com');
    expect(field('takedown-reason').value).toBe('This report is about my own site.');
    expect(button().hasAttribute('aria-busy')).toBe(false);
    expect(button().disabled).toBe(false);
    // Issue #425: focus moves to the refusal, so it is where a keyboard user is.
    expect(document.activeElement).toBe(alert);
  });

  it('validation: the fields carry the browser’s checks, each labelled', () => {
    act(() => root.render(<TakedownFormV2 />));
    expect(field('takedown-domain').required).toBe(true);
    expect(field('takedown-email').type).toBe('email');
    expect(field('takedown-email').required).toBe(true);
    const reason = host.querySelector<HTMLTextAreaElement>('#takedown-reason')!;
    expect(reason.required).toBe(true);
    expect(reason.minLength).toBe(10);
    for (const id of ['takedown-domain', 'takedown-email', 'takedown-reason'])
      expect(host.querySelector(`label[for="${id}"]`), id).not.toBeNull();
  });

  it('failure with no known code: the general sentence, announced and focused', async () => {
    const { settle } = pending();
    act(() => root.render(<TakedownFormV2 />));
    await fillAndSend();
    await settle(answer(500, {}));
    const alert = host.querySelector('[role="alert"]')!;
    expect(words(alert).replace(/^!/, '')).toBe('Could not submit your request. Please try again.');
    expect(document.activeElement).toBe(alert);
  });

  it('sent: the confirmation, announced, in place of the form', async () => {
    const { settle } = pending();
    act(() => root.render(<TakedownFormV2 />));
    await fillAndSend();
    await settle(answer(200, {}));
    expect(host.querySelector('form')).toBeNull();
    expect(words(host.querySelector('[role="status"]'))).toBe(
      'Thanks. We received your request and will review within 2 business days.',
    );
    // Issue #425: focus moves to the confirmation, which replaced the form it was in.
    expect(document.activeElement).toBe(host.querySelector('[role="status"]'));
  });
});
