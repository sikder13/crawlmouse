// @vitest-environment jsdom
/**
 * Issue #770: the whole Site page, as its preview draws it, hands the account's zone to the public
 * link's expiry. The fixture's account is in America/Indiana/Indianapolis.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ShareControlPreview } from '../../app/(v2-preview)/v2-preview/_preview/ShareControlPreview';
import { shellPreview, sitePreview } from '../../app/(v2-preview)/v2-preview/_preview/accounts';
import { SiteScreen } from '../../components/v2/screens/site/SiteScreen';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('{}', { status: 404 })),
  );
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it.each([
  ['the fixture’s own zone', null, 'on 1 Jul 2099, 06:02 EDT'],
  ['Asia/Tokyo', 'Asia/Tokyo', 'on 1 Jul 2099, 19:02 GMT+9'],
])('the Site page shows the expiry in the account’s zone: %s', async (_name, timeZone, words) => {
  const data = sitePreview('home');
  if (timeZone) data.settings = { ...data.settings, timeZone };
  await act(async () =>
    root.render(
      <ShareControlPreview>
        <SiteScreen data={data} shell={shellPreview('home')} />
      </ShareControlPreview>,
    ),
  );
  await act(async () => {
    await new Promise((done) => setTimeout(done, 0));
  });
  const select = host.querySelector<HTMLSelectElement>('select[aria-label="Public link expires"]')!;
  expect(select.disabled).toBe(false);
  expect(select.selectedOptions[0]!.textContent).toBe(words);
});
