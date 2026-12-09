// @vitest-environment jsdom
/**
 * The signed-in fix page (d1/research/v2-fix.html), each screen as its preview draws it on a live
 * page: the head says what its view says, its one action does its work (a form posts to its route
 * and is not stopped; a link goes where its route says), the rail marks Sites as where the reader is,
 * and the steps area is the steps, the Pro wall or the closed line as the screen calls for.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import {
  FIX_ACCOUNT_NAMES,
  FIX_ACCOUNT_PREVIEWS,
} from '../../app/(v2-preview)/v2-preview/_preview/fix-account';
import { LiveActions } from '../../components/v2/screens/account/LiveActions';
import { FixAccountScreen } from '../../components/v2/screens/fix-account/FixAccountScreen';
import { FIX_ACCOUNT_COPY } from '../../lib/v2/copy/fix-account';
import { ACCOUNT_ACTIONS } from '../../lib/v2/view/account-actions';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

function mount(name: (typeof FIX_ACCOUNT_NAMES)[number]) {
  const data = FIX_ACCOUNT_PREVIEWS[name]();
  const host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() =>
    root!.render(
      <LiveActions>
        <FixAccountScreen data={data} />
      </LiveActions>,
    ),
  );
  return { data, host };
}

/** The route pattern a concrete path fills: each `[param]` stands for one path segment. */
const fills = (pattern: string, path: string) =>
  new RegExp(`^${pattern.replace(/\[[^\]]+\]/g, '[^/]+')}$`).test(path.split(/[?#]/)[0]!);

const EXPECTED: Record<
  (typeof FIX_ACCOUNT_NAMES)[number],
  { action: string | null; steps: string }
> = {
  open: { action: FIX_ACCOUNT_COPY.markDone, steps: 'packet' },
  locked: { action: 'pro', steps: FIX_ACCOUNT_COPY.wallBody },
  rechecking: { action: null, steps: 'packet' },
  reopened: { action: FIX_ACCOUNT_COPY.markDone, steps: 'packet' },
  proven: { action: FIX_ACCOUNT_COPY.goToSites, steps: FIX_ACCOUNT_COPY.closed },
  'no-answer': { action: FIX_ACCOUNT_COPY.runCheckNow, steps: 'packet' },
};

describe('the signed-in fix page, screen by screen', () => {
  it('has a preview of each of the design’s screens', () => {
    expect([...FIX_ACCOUNT_NAMES].sort()).toEqual(Object.keys(EXPECTED).sort());
    expect(new Set(FIX_ACCOUNT_NAMES.map((n) => FIX_ACCOUNT_PREVIEWS[n]().head.screen)).size).toBe(
      FIX_ACCOUNT_NAMES.length,
    );
  });

  it.each(FIX_ACCOUNT_NAMES)(
    '%s: the head is its view’s, and Sites is where the reader is',
    (name) => {
      const { data, host } = mount(name);
      expect(host.querySelectorAll('h1')).toHaveLength(1);
      expect(host.querySelector('h1')!.textContent).toBe(data.head.title);
      expect(host.querySelector('[data-v2-fix-head]')!.textContent).toContain(data.head.crumb);
      const sites = [...host.querySelectorAll('aside nav a')].find((a) =>
        /^Sites/.test(a.textContent!),
      );
      expect(sites?.getAttribute('aria-current')).toBe('location');
    },
  );

  it.each(FIX_ACCOUNT_NAMES)('%s: its one action does its work', (name) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { data, host } = mount(name);
    const head = host.querySelector('[data-v2-fix-head]')!;
    const want = EXPECTED[name].action;
    const p = data.head.primary;
    if (want === null) {
      expect(p).toBeNull();
      expect(head.querySelector('form, a[href]')).toBeNull();
      return;
    }
    expect(p).not.toBeNull();
    if (want === 'pro') expect(p!.label).toMatch(/Pro/);
    else expect(p!.label).toBe(want);
    expect(fills(p!.route, p!.href) || p!.route === ACCOUNT_ACTIONS.packet.route).toBe(true);
    if (p!.method === 'post') {
      const form = head.querySelector<HTMLFormElement>('form')!;
      expect(form.getAttribute('action')).toBe(p!.href);
      expect(form.getAttribute('method')).toBe('post');
      let prevented: boolean | null = null;
      const listen = (e: Event) => {
        prevented = e.defaultPrevented;
      };
      document.addEventListener('submit', listen);
      act(() => form.querySelector<HTMLButtonElement>('button[type="submit"]')!.click());
      document.removeEventListener('submit', listen);
      expect(prevented).toBe(false);
    } else {
      const link = head.querySelector<HTMLAnchorElement>('a[href]')!;
      expect(link.getAttribute('href')).toBe(p!.href);
      expect(link.textContent).toContain(p!.label);
    }
  });

  it.each(FIX_ACCOUNT_NAMES)('%s: the steps, the wall or the closed line', (name) => {
    const { data, host } = mount(name);
    const note = host.querySelector('[data-v2-fix-steps]');
    if (EXPECTED[name].steps === 'packet') {
      expect(data.fix.kind).toBe('open');
      expect(note).toBeNull();
      // The packet card is the fix page's own: the packet, and the controls that copy and save it.
      const packet = host.querySelector('[data-v2-fix-packet]');
      expect(packet?.querySelectorAll('button').length).toBeGreaterThan(0);
      expect(packet?.textContent).toContain('Change');
    } else {
      expect(note!.textContent).toContain(EXPECTED[name].steps);
    }
  });
});

describe('the facts card and the next fix', () => {
  it.each(FIX_ACCOUNT_NAMES)('%s: draws each fact its view holds, in order', (name) => {
    const { data, host } = mount(name);
    const dl = host.querySelector('[data-v2-fix-facts]')!;
    expect(dl.getAttribute('aria-label')).toBe(data.facts.title);
    expect([...dl.querySelectorAll('dt')].map((d) => d.textContent)).toEqual(
      data.facts.rows.map((r) => `${r.label}${r.note ?? ''}`),
    );
    expect([...dl.querySelectorAll('dd')].map((d) => d.textContent)).toEqual(
      data.facts.rows.map((r) => r.value),
    );
  });

  it.each(FIX_ACCOUNT_NAMES)('%s: links the next fix where there is one', (name) => {
    const { data, host } = mount(name);
    const a = host.querySelector<HTMLAnchorElement>('[data-v2-fix-next] a');
    if (data.next === null) expect(a).toBeNull();
    else
      expect([a!.getAttribute('href'), a!.textContent]).toEqual([data.next.href, data.next.label]);
  });
});

describe('one primary action on each screen (rule 3, tests/visual/layout.spec.ts orange)', () => {
  it.each(FIX_ACCOUNT_NAMES)(
    '%s: one data-v2-primary; the packet’s copy is it only when the head has none',
    (name) => {
      const { data, host } = mount(name);
      const primaries = host.querySelectorAll('[data-v2-primary]');
      expect(primaries).toHaveLength(1);
      const inPacket = host.querySelector('[data-v2-fix-packet] [data-v2-primary]');
      expect(inPacket !== null).toBe(data.head.primary === null);
    },
  );
});
