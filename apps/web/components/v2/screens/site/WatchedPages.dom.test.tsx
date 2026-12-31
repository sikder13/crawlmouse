// @vitest-environment jsdom
/** Issue #696: the watched pages section as drawn, and what its form and Remove buttons send. */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WatchedPagesView } from '../../../../lib/v2/view/watched-pages';
import { LiveActions } from '../account/LiveActions';

const refresh = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh }),
  usePathname: () => '/timeline/watched-pages',
}));

const { WatchedPages } = await import('./WatchedPages');
const { watchedPagesPreview } =
  await import('../../../../app/(v2-preview)/v2-preview/_preview/watched-pages');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  refresh.mockReset();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const json = (status: number, body: unknown) =>
  ({ ok: status < 300, status, json: async () => body }) as Response;
function server(answer: () => Response | Promise<Response>) {
  const fetch = vi.fn(async (_url: string, _init?: RequestInit) => answer());
  vi.stubGlobal('fetch', fetch);
  return fetch;
}
function draw(data: WatchedPagesView = watchedPagesPreview('pages'), live = true) {
  const screen = <WatchedPages data={data} />;
  act(() => root.render(live ? <LiveActions>{screen}</LiveActions> : screen));
}

const main = () => host.querySelector('main')!;
const text = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ');
const said = () => text(main().querySelector('[role="status"]'));
const named = (label: string) =>
  [...main().querySelectorAll('button')].filter((b) => b.textContent === label);
const input = (name: string) => main().querySelector<HTMLInputElement>(`input[name="${name}"]`)!;
const rows = () => [...main().querySelectorAll('tbody tr')];
const submit = () =>
  act(async () => {
    main()
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });

describe('the table', () => {
  it('gives each page’s state, times and count, and "Not checked" where it was never read', () => {
    draw();
    expect([...main().querySelectorAll('thead th')].map((th) => text(th))).toEqual([
      'Page',
      'Latest state',
      'Last checked',
      'Last changed',
      'Remove',
    ]);
    expect(text(main())).toContain('4 of 25 pages');
    const [home, tents, prices, lantern] = rows().map((r) => text(r));
    expect(home).toMatch(/^\/Home.*Answered 200.*5 of 5 crawlers let in.*No change seen/);
    expect(tents).toContain('Answered 404');
    expect(prices).toContain('4 of 5 crawlers let in');
    expect(lantern!.match(/Not checked/g)).toHaveLength(3);
    expect(lantern).not.toMatch(/Answered|let in/);
  });

  it('says beside a page whose address never worked to check it, and beside no other', () => {
    const warning = 'This page answered 404 when we tried it. Check the address.';
    draw();
    expect(text(main())).not.toContain('Check the address');
    const data = watchedPagesPreview('pages');
    draw({ ...data, pages: data.pages.map((p, i) => (i === 1 ? { ...p, warning } : p)) });
    expect(rows().map((r) => text(r).includes(warning))).toEqual([false, true, false, false]);
    expect(text(rows()[1])).toContain('Answered 404');
  });

  it('says there are none, and still offers the form', () => {
    draw(watchedPagesPreview('empty'));
    expect(main().querySelector('table')).toBeNull();
    expect(text(main())).toContain('0 of 25 pages');
    expect(text(main())).toContain('No page is being watched on this site yet.');
    expect(named('Add page')).toHaveLength(1);
  });

  it('offers a reader who may not write no form and no Remove', () => {
    draw(watchedPagesPreview('read-only'));
    expect(rows()).toHaveLength(4);
    expect(main().querySelectorAll('form, button')).toHaveLength(0);
    expect(text(main())).toContain('Only the account’s owner can add or remove pages.');
  });

  it('at 25 has a sentence in place of the form', () => {
    const data = watchedPagesPreview('pages');
    const pages = Array.from({ length: 25 }, (_, i) => ({ ...data.pages[0]!, id: `p${i}` }));
    draw({ ...data, pages });
    expect(main().querySelector('form')).toBeNull();
    expect(text(main())).toContain('This site has its 25 watched pages.');
    expect(named('Remove')).toHaveLength(25);
  });

  it('leads back to the timeline of the same site', () => {
    draw();
    const back = [...main().querySelectorAll('a')].find((a) => text(a) === 'Back to the timeline')!;
    expect(back.getAttribute('href')).toBe('/timeline?site=00000000-0000-4000-8000-000000000900');
  });

  it.each(['<script>alert(1)</script>', '<img src=x onerror=alert(1)>', 'javascript:alert(1)'])(
    'draws a path and a label as text: %s',
    (evil) => {
      const data = watchedPagesPreview('pages');
      draw({ ...data, pages: [{ ...data.pages[0]!, path: `/${evil}`, label: evil }] });
      expect(text(rows()[0]).split(evil).length - 1).toBe(2);
      expect(main().querySelectorAll('script, img, [onerror], tbody a')).toHaveLength(0);
    },
  );
});

describe('adding', () => {
  it('posts what was typed once, says so, clears the form and reads the page again', async () => {
    let answer!: (r: Response) => void;
    const fetch = server(() => new Promise<Response>((r) => (answer = r)));
    draw();
    input('url').value = '/new';
    input('label').value = 'New';
    await submit();
    await submit();
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe('/api/sites/00000000-0000-4000-8000-000000000900/watched-pages');
    expect(init!.method).toBe('POST');
    expect(JSON.parse(String(init!.body))).toEqual({ url: '/new', label: 'New' });
    expect(named('Adding…')[0]!.disabled).toBe(true);
    await act(async () => answer(json(201, { added: true, page: { path: '/new' } })));
    expect(said()).toBe('/new is now watched.');
    expect(input('url').value).toBe('');
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it.each<[string, object, string]>([
    [
      'the other spelling was stored',
      { page: { path: '/about', last_status: 200 }, servedAt: '/about/' },
      '/about is now watched. We read it at /about/, the address the site answered at.',
    ],
    [
      'the page answered 404',
      { page: { path: '/about', last_status: 404 } },
      '/about is now watched. It answered 404 when we tried it.',
    ],
    [
      'the page answered 410',
      { page: { path: '/about', last_status: 410 } },
      '/about is now watched. It answered 410 when we tried it.',
    ],
    [
      'it answered where it was typed',
      { page: { path: '/about', last_status: 200 } },
      '/about is now watched.',
    ],
    ['it was not asked', { page: { path: '/about', last_status: null } }, '/about is now watched.'],
  ])('says what was done where %s', async (_what, answer, sentence) => {
    server(() => json(201, { added: true, ...answer }));
    draw();
    input('url').value = '/about';
    await submit();
    expect(said()).toBe(sentence);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it.each([
    [200, { added: false, code: 'exists', message: 'Already there.' }, 'Already there.'],
    [409, { code: 'full', message: 'At most 25.' }, 'At most 25.'],
    [401, { code: 'auth_required' }, 'You are signed out'],
    [404, { code: 'not_found' }, 'could not be found'],
    [403, null, 'no clear answer'],
  ])(
    '%s with %j says a plain sentence and keeps what was typed',
    async (status, body, sentence) => {
      server(() => json(status, body));
      draw();
      input('url').value = '/new';
      await submit();
      expect(said()).toContain(sentence);
      expect(input('url').value).toBe('/new');
      expect(refresh).not.toHaveBeenCalled();
      expect(named('Add page')[0]!.disabled).toBe(false);
    },
  );

  it('marks the address as the field at fault for a 400, and for nothing else', async () => {
    for (const [status, invalid] of [
      [400, 'true'],
      [409, null],
    ] as const) {
      server(() => json(status, { message: 'No.' }));
      draw();
      await submit();
      expect(input('url').getAttribute('aria-invalid')).toBe(invalid);
    }
  });

  it('with no answer at all says the change may not have been saved', async () => {
    server(() => Promise.reject(new TypeError('Failed to fetch')));
    draw();
    await submit();
    expect(said()).toContain('may not have been saved');
  });
});

describe('removing', () => {
  it('sends the row’s id, says so and leaves the reader at what was said', async () => {
    const fetch = server(() => json(200, { removed: true }));
    draw();
    await act(async () => named('Remove')[1]!.click());
    const [, init] = fetch.mock.calls[0]!;
    expect(init!.method).toBe('DELETE');
    expect(JSON.parse(String(init!.body))).toEqual({ id: '00000000-0000-4000-8000-000000000002' });
    expect(said()).toBe('/collections/tents is no longer watched.');
    expect(document.activeElement).toBe(main().querySelector('[role="status"]'));
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('takes the row away and counts one page fewer once the page is read again', async () => {
    server(() => json(200, { removed: true }));
    const data = watchedPagesPreview('pages');
    refresh.mockImplementation(() =>
      root.render(
        <LiveActions>
          <WatchedPages data={{ ...data, pages: data.pages.filter((_, i) => i !== 1) }} />
        </LiveActions>,
      ),
    );
    draw(data);
    await act(async () => named('Remove')[1]!.click());
    expect(
      rows()
        .map((r) => text(r))
        .join(),
    ).not.toContain('/collections/tents');
    expect(text(main())).toContain('3 of 25 pages');
  });

  it('names the page each button removes', () => {
    draw();
    expect(named('Remove').map((b) => b.getAttribute('aria-label'))).toEqual([
      'Remove /',
      'Remove /collections/tents',
      'Remove /pricing',
      'Remove /products/lantern?colour=storm-green',
    ]);
  });
});

it('a preview’s controls send nothing', async () => {
  const fetch = server(() => json(200, {}));
  draw(undefined, false);
  await submit();
  await act(async () => named('Remove')[0]!.click());
  expect(fetch).not.toHaveBeenCalled();
});
