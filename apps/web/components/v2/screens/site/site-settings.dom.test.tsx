// @vitest-environment jsdom
/**
 * The site page's settings on a live page (issue #518): they are in groups, a save is confirmed and
 * a refusal said beside the field with no navigation, and Remove stands apart and asks first.
 */
import axe from 'axe-core';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  shellPreview,
  sitePreview,
} from '../../../../app/(v2-preview)/v2-preview/_preview/accounts';
import { isRemoveConfirmed, parseEditBody } from '../../../../lib/v2/account/sites';
import { NOTICE_LINES } from '../../../../lib/v2/copy/notices';
import { SITE_COPY } from '../../../../lib/v2/copy/site';
import { LiveActions } from '../account/LiveActions';
import { SiteScreen } from './SiteScreen';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { refresh } = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh }),
  usePathname: () => '/sites/x',
}));

let root: Root;
let host: HTMLDivElement;

const answer = (status: number, body: unknown) =>
  vi.fn(async (_url: string, _init: RequestInit) => new Response(JSON.stringify(body), { status }));

const table = () => host.querySelector('table[aria-label="Site settings"]')!;
const row = (label: string) =>
  [...table().querySelectorAll('tbody tr')].find(
    (r) => r.querySelector('th[scope="row"]')?.textContent === label,
  )!;
const said = (label: string, role: 'status' | 'alert') =>
  row(label).querySelector(`[role="${role}"]`)?.textContent ?? '';
const field = (label: string) => row(label).querySelector<HTMLInputElement>('input[type="text"]')!;

/** Submits the row's form; false when the page kept it from navigating. */
async function save(label: string, value?: string): Promise<boolean> {
  if (value !== undefined) field(label).value = value;
  let native = true;
  await act(async () => {
    native = row(label)
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((done) => setTimeout(done, 0));
  });
  return native;
}

beforeEach(async () => {
  refresh.mockClear();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root.render(
      <LiveActions>
        <SiteScreen data={sitePreview('home')} shell={shellPreview('home')} />
      </LiveActions>,
    ),
  );
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe('the site’s settings (issue #518)', () => {
  it('are in groups, each under its own heading', () => {
    const groups = [...table().querySelectorAll('tbody')].map((b) => [
      b.querySelector('tr[data-v2-group]')?.textContent,
      [...b.querySelectorAll('th[scope="row"]')].map((th) => th.textContent),
    ]);
    expect(groups).toEqual([
      ['Checks', ['Schedule', 'Page cap']],
      ['Comparison', ['Competitor']],
      ['Deploys', ['Staging']],
      ['Sharing', ['Public link']],
    ]);
  });

  it('each header has cells it heads, as axe reads the grouped table', async () => {
    const rule = 'th-has-data-cells';
    const r = await axe.run(table(), { runOnly: { type: 'rule', values: [rule] } });
    expect(r.passes.map((p) => p.id)).toEqual([rule]);
    expect(r.incomplete).toEqual([]);
    expect(r.violations).toEqual([]);
  });

  it('a save is confirmed beside its field, and the values are read again', async () => {
    const fetcher = answer(200, { stagingSiteId: null });
    vi.stubGlobal('fetch', fetcher);
    expect(said('Schedule', 'status')).toBe('');
    await save('Schedule');
    expect(said('Schedule', 'status')).toContain(SITE_COPY.save.saved);
    expect(said('Competitor', 'status')).toBe('');
    expect(refresh).toHaveBeenCalledTimes(1);
    const [, init] = fetcher.mock.calls[0]!;
    expect(init.method).toBe('PATCH');
    expect(parseEditBody(JSON.parse(String(init.body)))).toMatchObject({ schedule: 'weekly' });
  });

  it('saving a competitor does not navigate, so the reader keeps their place', async () => {
    const fetcher = answer(200, { stagingSiteId: null });
    vi.stubGlobal('fetch', fetcher);
    expect(await save('Competitor', 'rival.example'), 'the form’s own submit').toBe(false);
    expect(said('Competitor', 'status')).toContain(SITE_COPY.save.saved);
    expect(parseEditBody(JSON.parse(String(fetcher.mock.calls[0]![1].body)))).toEqual({
      competitorHosts: ['rival.example'],
    });
  });

  it.each([
    [422, 'host_refused', NOTICE_LINES.host_refused(null)],
    [400, 'invalid_host', NOTICE_LINES.invalid_host(null)],
    [409, 'site_exists', NOTICE_LINES.site_exists(null)],
    [401, 'auth_required', SITE_COPY.save.signedOut],
    [500, 'something_else', SITE_COPY.save.failed],
  ])('a staging address refused (%i %s) says why beside the field', async (status, code, line) => {
    vi.stubGlobal('fetch', answer(status, { code, field: 'stagingUrl' }));
    await save('Staging', 'private.example');
    expect(said('Staging', 'alert')).toContain(line);
    expect(said('Staging', 'status')).toBe('');
    const input = field('Staging');
    expect(input.value).toBe('private.example');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById(input.getAttribute('aria-describedby')!)?.textContent).toContain(
      line,
    );
    expect(refresh).not.toHaveBeenCalled();
  });

  it('a request that fails says so', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Promise.reject(new Error('offline'))),
    );
    await save('Staging', 'staging.example');
    expect(said('Staging', 'alert')).toContain(SITE_COPY.save.failed);
  });
});

describe('Remove this site (issue #518)', () => {
  const card = () => host.querySelector('#remove')!;
  const button = (name: string) =>
    [...card().querySelectorAll('button')].find((b) => b.textContent === name) ?? null;
  const press = (name: string) => act(async () => button(name)!.click());

  it('stands outside the settings', () => {
    expect(table().textContent).not.toContain('Remove');
    expect(card().contains(table())).toBe(false);
    expect(card().querySelector('h2')?.textContent).toBe('Remove this site');
  });

  it('asks before it removes: the first press posts nothing, the second is what the route reads', async () => {
    expect(card().querySelector('form')).toBeNull();
    await press('Remove');
    const group = card().querySelector('[role="group"]')!;
    expect(document.getElementById(group.getAttribute('aria-labelledby')!)?.textContent).toBe(
      'Remove example-outfitter.com from this account?',
    );
    expect(button('Yes, remove this site')?.type).toBe('submit');
    const { _method, ...fields } = Object.fromEntries(new FormData(card().querySelector('form')!));
    expect(_method).toBe('DELETE');
    expect(isRemoveConfirmed(fields)).toBe(true);
  });

  it('moves focus to Cancel when it asks, and back to Remove when cancelled', async () => {
    await press('Remove');
    expect(document.activeElement).toBe(button('Cancel'));
    await press('Cancel');
    expect(card().querySelector('[role="group"]')).toBeNull();
    expect(document.activeElement).toBe(button('Remove'));
  });
});
