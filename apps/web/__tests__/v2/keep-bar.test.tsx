// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { KeepBar } from '../../components/v2/screens/result/KeepBar';
import { ResultScreen } from '../../components/v2/screens/result/ResultScreen';
import { numberWord } from '../../lib/v2/words';
import { RESULT_PREVIEWS } from '../../app/(v2-preview)/v2-preview/_preview/screens';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
});

function mount(el: React.ReactElement) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(el));
  return host;
}

describe('KeepBar', () => {
  it('posts, and stops the submit, so an email never lands in a URL', () => {
    const host = mount(<KeepBar domain="x.com" expires="26 Oct, 02:34 UTC" initial="open" />);
    const form = host.querySelector('form');
    expect(form?.getAttribute('method')).toBe('post');
    const submit = new Event('submit', { bubbles: true, cancelable: true });
    act(() => {
      form?.dispatchEvent(submit);
    });
    expect(submit.defaultPrevented).toBe(true);
  });

  it('with a check id, the real submit posts JSON to the magic-link route and puts the email in no URL', async () => {
    const CHECK = '0b8c6f8e-3c55-4d1b-9a7a-2f0c4f9d6c11';
    const urls: string[] = [];
    const bodies: unknown[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      urls.push(url);
      bodies.push(JSON.parse(String(init.body)));
      return new Response('{"ok":true}', { status: 200 });
    });
    vi.stubGlobal('location', { ...window.location, assign: (u: string) => urls.push(u) });
    try {
      const host = mount(
        <KeepBar domain="x.com" expires="26 Oct, 02:34 UTC" initial="open" checkId={CHECK} />,
      );
      const form = host.querySelector('form')!;
      expect(form.getAttribute('action')).toBeNull();
      (form.querySelector('input[name="email"]') as HTMLInputElement).value = 'keeper@example.com';
      const submit = new Event('submit', { bubbles: true, cancelable: true });
      await act(async () => {
        form.dispatchEvent(submit);
        await new Promise((r) => setTimeout(r, 0));
      });
      expect(submit.defaultPrevented).toBe(true);
      expect(bodies).toEqual([
        expect.objectContaining({ email: 'keeper@example.com', claimCheckId: CHECK }),
      ]);
      expect(urls).toEqual(['/api/auth/magic-link', '/check-email?kind=from-audit&site=x.com']);
      for (const u of [...urls, document.location.href]) expect(u).not.toContain('keeper');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('without a check id, the submit sends nothing', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    try {
      const host = mount(<KeepBar domain="x.com" expires="26 Oct, 02:34 UTC" initial="open" />);
      await act(async () => {
        host
          .querySelector('form')!
          .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      });
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('dismisses to the expiry line, and opens again', () => {
    const host = mount(<KeepBar domain="x.com" expires="26 Oct, 02:34 UTC" initial="open" />);
    const notNow = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Not now');
    act(() => notNow?.click());
    expect(host.textContent).toContain('Not kept. This page expires 26 Oct, 02:34 UTC.');
    const keep = [...host.querySelectorAll('button')].find(
      (b) => b.textContent === 'Keep this audit',
    );
    act(() => keep?.click());
    expect(host.querySelector('form')).not.toBeNull();
  });
});

describe('number words', () => {
  it('spells up to twenty and writes larger counts in digits', () => {
    expect(numberWord(14)).toBe('fourteen');
    expect(numberWord(20)).toBe('twenty');
    expect(numberWord(21)).toBe('21');
    expect(numberWord(1284)).toBe('1,284');
    expect(() => numberWord(-1)).toThrow();
    expect(() => numberWord(1.5)).toThrow();
  });

  it('renders a result with more than twenty fixes', () => {
    const base = RESULT_PREVIEWS['bad-site']();
    const fixes = { ...base.fixes!, total: 21, pro: 18 };
    const out = renderToStaticMarkup(<ResultScreen data={{ ...base, fixes }} />);
    expect(out).toContain('21 fixes, largest effect first');
    expect(out).toContain('All 21, and this site checked every week.');
  });
});
