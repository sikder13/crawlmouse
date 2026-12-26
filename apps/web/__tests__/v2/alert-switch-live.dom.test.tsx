// @vitest-environment jsdom
/**
 * The site page's alert switches on a LIVE page (note 154; Q2 journey, row 12). With JavaScript on,
 * a press must send the request the form sends without it: not stopped, the same method, action and
 * fields, with `enabled` the state the switch moves to. The route answers a form with a redirect to
 * the site page, so the page it sends back draws the saved state; a refused save comes back with
 * `?notice=<code>`, the switch as the server holds it and the refusal's own words in a live region.
 * The preview's stop is `site-alerts.test.tsx`; what a real browser reads at submit is pinned for the
 * shared Switch in tests/visual/switch.spec.ts.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { LiveActions } from '../../components/v2/screens/account/LiveActions';
import { SiteScreen } from '../../components/v2/screens/site/SiteScreen';
import { shellPreview, sitePreview } from '../../app/(v2-preview)/v2-preview/_preview/accounts';
import { noticeLine } from '../../lib/v2/copy/notices';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// A setting's Save reads the page again through the router, which this mount does not have.
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: () => undefined }),
  usePathname: () => '/sites/x',
}));

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  vi.useRealTimers();
});

function mountLive(notice: ReturnType<typeof noticeLine> = null) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() =>
    root!.render(
      <LiveActions>
        <SiteScreen data={sitePreview('home')} shell={shellPreview('home')} notice={notice} />
      </LiveActions>,
    ),
  );
  return host;
}

const switchesOf = (host: HTMLElement) => [
  ...host.querySelectorAll<HTMLButtonElement>('button[role="switch"]'),
];

describe('the site page’s alert switches, live', () => {
  it('a press sends the request the form sends without JavaScript, then the switch flips', () => {
    vi.useFakeTimers();
    const host = mountLive();
    const switches = switchesOf(host);
    expect(switches).toHaveLength(6);
    for (const s of switches) {
      const form = s.closest('form')!;
      const was = s.getAttribute('aria-checked');
      // What a submit reads with no JavaScript: the form as the server drew it.
      const noJs = [...new FormData(form).entries()];
      expect(Object.fromEntries(noJs).enabled).toBe(String(was !== 'true'));
      const sent: { prevented: boolean; method: string; action: string; fields: unknown }[] = [];
      // On the document, so React's listener on its root has run first; then stop jsdom, which
      // cannot navigate.
      const listen = (e: Event) => {
        const f = e.target as HTMLFormElement;
        sent.push({
          prevented: e.defaultPrevented,
          method: f.method,
          action: f.getAttribute('action')!,
          fields: [...new FormData(f).entries()],
        });
        e.preventDefault();
      };
      document.addEventListener('submit', listen);
      act(() => s.click());
      document.removeEventListener('submit', listen);
      expect(sent).toEqual([
        { prevented: false, method: 'post', action: form.getAttribute('action'), fields: noJs },
      ]);
      act(() => vi.runAllTimers());
      expect(s.getAttribute('aria-checked')).toBe(String(was !== 'true'));
    }
  });

  it('keeps each switch’s role, name and form', () => {
    const host = mountLive();
    for (const s of switchesOf(host)) {
      expect(s.type).toBe('submit');
      expect(s.getAttribute('aria-label')).toBe(s.closest('tr')!.querySelector('th')!.textContent);
      expect(s.closest('form')!.getAttribute('action')).toMatch(
        /^\/api\/sites\/[^/]+\/alert-rules$/,
      );
    }
  });

  it('a refused save comes back with the switch as the server holds it, and says why in a live region', () => {
    const before = switchesOf(mountLive()).map((s) => s.getAttribute('aria-checked'));
    act(() => root?.unmount());
    document.body.innerHTML = '';
    // The route's answer to a refused form: back to the site page with `?notice=<code>`.
    const notice = noticeLine({ notice: 'upgrade_required' }, 'UTC');
    expect(notice).not.toBeNull();
    const host = mountLive(notice);
    expect(switchesOf(host).map((s) => s.getAttribute('aria-checked'))).toEqual(before);
    const live = host.querySelector('[role="status"], [role="alert"]');
    expect(live?.textContent).toContain(notice!.text);
  });
});
