// @vitest-environment jsdom
/** The client matrix's import form (issue #542): what it sends, and what it says of each answer. */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IMPORT_ENDPOINT } from '../../../../lib/v2/agency/import-list';
import { MATRIX_COPY } from '../../../../lib/v2/copy/agency';
import { LiveActions } from '../account/LiveActions';
import { ImportSites } from './ImportSites';

const { refresh } = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const COPY = MATRIX_COPY.import;
const fetchMock = vi.fn<typeof fetch>();
let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  fetchMock.mockReset();
  refresh.mockReset();
  vi.unstubAllGlobals();
});

const render = (left = 25, live = true) =>
  act(() => {
    const form = <ImportSites importer={{ left, open: false }} />;
    root.render(live ? <LiveActions>{form}</LiveActions> : form);
  });
const list = () => host.querySelector('textarea')!;
const alert = () => host.querySelector('[role="alert"]')!.textContent;
const send = (text: string) =>
  act(async () => {
    list().value = text;
    host
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
async function choose(content: string, name: string) {
  // Every browser has File.text(); jsdom does not.
  const file = Object.assign(new File([content], name), { text: async () => content });
  const input = host.querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  await act(async () => {
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 20));
  });
}

describe('the import form', () => {
  it('is on a live page only, and not while every site of the plan is in use', () => {
    render(25, false);
    expect(host.innerHTML).toBe('');
    render(0);
    expect(host.innerHTML).toBe('');
    render(1);
    expect(host.querySelector('summary')!.textContent).toBe(COPY.summary);
  });

  it('sends the list, draws a row for each address, reads the page again and keeps the list to correct', async () => {
    render();
    fetchMock.mockResolvedValue(
      Response.json({
        added: 1,
        results: [
          { input: 'a.example', outcome: 'added', message: 'Queued.' },
          { input: 'not a site', outcome: 'invalid_host', message: 'Not an address.' },
        ],
      }),
    );
    await send('a.example\nnot a site');
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe(IMPORT_ENDPOINT);
    expect(JSON.parse(String(init!.body))).toEqual({ domains: 'a.example\nnot a site' });
    expect(host.querySelector('[role="status"]')!.textContent).toBe('1 of 2 addresses added.');
    const rows = [...host.querySelectorAll('tbody tr')];
    expect(rows.map((r) => r.querySelector('th')!.textContent)).toEqual([
      'a.example',
      'not a site',
    ]);
    expect(
      rows.map((r) => r.querySelector('[data-v2-pill]')!.getAttribute('data-v2-pill')),
    ).toEqual(['ok', 'warn']);
    expect(rows[1]!.textContent).toContain('Not an address.');
    expect(list().value).toBe('a.example\nnot a site');
    expect(refresh).toHaveBeenCalledTimes(1);
    // The import that fills the plan keeps its results.
    render(0);
    expect(host.querySelectorAll('tbody tr')).toHaveLength(2);
  });

  it('says why a list was refused, in the route’s words, and draws no results', async () => {
    render();
    fetchMock.mockResolvedValue(
      Response.json({ code: 'too_many_domains', message: 'Nothing was added.' }, { status: 400 }),
    );
    await send('a.example');
    expect(alert()).toBe('Nothing was added.');
    expect(host.querySelector('table')).toBeNull();
    expect(list().value).toBe('a.example');
  });

  it('says so when it has no list, no session or no answer', async () => {
    render();
    await send('  ');
    expect(alert()).toBe(COPY.empty);
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockResolvedValueOnce(Response.json({ code: 'auth_required' }, { status: 401 }));
    await send('a.example');
    expect(alert()).toBe(COPY.signedOut);
    fetchMock.mockRejectedValueOnce(new TypeError('offline'));
    await send('a.example');
    expect(alert()).toBe(COPY.failed);
  });

  it('fills the list from a CSV file, and refuses a spreadsheet’s own file', async () => {
    render();
    await choose('Domain\na.example', 'clients.csv');
    expect(list().value).toBe('Domain\na.example');
    await choose('PK\0\0', 'clients.xlsx');
    expect(alert()).toBe(COPY.notText);
    expect(list().value).toBe('Domain\na.example');
  });
});
