// @vitest-environment jsdom
/**
 * "Copy all as one prompt" on the site page (issue #683): nothing is fetched before the press, a press
 * copies the text the route answers with, and what stops it is said. The screen is the previews' own;
 * fetch and the clipboard are fakes.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ACCOUNT_VIEWERS,
  shellPreview,
  sitePreview,
} from '../../../../app/(v2-preview)/v2-preview/_preview/accounts';
import { SITE_COPY } from '../../../../lib/v2/copy/site';
import { fixture } from '../../../../lib/v2/fixtures';
import { fixesPrompt } from '../../../../lib/v2/view/site';
import { SiteScreen } from './SiteScreen';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SAY = SITE_COPY.copyPrompt;
const SITE = '50000000-0000-4000-8000-000000000001';
const HREF = `/api/sites/${SITE}/fixes-prompt?page=1`;
const PROMPT = fixesPrompt(fixture('bad-site'), ACCOUNT_VIEWERS.home(), SITE)!;

let root: Root;
let host: HTMLDivElement;
const writeText = vi.fn(async (_: string) => undefined);
const clipboard = (value: unknown) =>
  Object.defineProperty(navigator, 'clipboard', { value, configurable: true });

const answer = (status: number, body: unknown) =>
  vi.fn(
    async (_url: string, _init?: RequestInit) => new Response(JSON.stringify(body), { status }),
  );

const button = () =>
  [...host.querySelectorAll('button')].find((b) => b.textContent === SITE_COPY.copyAll)!;
/** The status region beside the button. */
const said = () => button().parentElement!.querySelector('[role="status"]')!.textContent;

async function draw(fetcher: ReturnType<typeof answer>) {
  vi.stubGlobal('fetch', fetcher);
  await act(async () =>
    root.render(<SiteScreen data={sitePreview('home')} shell={shellPreview('home')} />),
  );
}
async function press() {
  await act(async () => {
    button().click();
    await new Promise((done) => setTimeout(done, 0));
  });
}

beforeEach(() => {
  writeText.mockClear();
  clipboard({ writeText });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe('Copy all as one prompt', () => {
  it('fetches nothing until it is pressed, then copies exactly the text the route returns', async () => {
    const fetcher = answer(200, { prompt: PROMPT });
    await draw(fetcher);
    expect(fetcher).not.toHaveBeenCalled();
    expect(host.innerHTML).not.toContain(PROMPT.split('\n').at(-1)!);
    expect(said()).toBe('');
    await press();
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0]![0]).toBe(HREF);
    expect(writeText.mock.calls).toEqual([[PROMPT]]);
    expect(said()).toBe('Copied');
  });

  it.each([
    ['a plan that does not open every packet', 402, { code: 'upgrade_required' }, SAY.paywall],
    ['no fix left to copy', 404, { code: 'no_packet' }, SAY.none],
    ['a session that has ended', 401, { code: 'auth_required' }, SAY.failed],
    ['a server error', 500, {}, SAY.failed],
    ['an answer with no prompt', 200, { prompt: '' }, SAY.failed],
  ])('%s is said, and nothing is copied', async (_what, status, body, sentence) => {
    await draw(answer(status, body));
    await press();
    expect(writeText).not.toHaveBeenCalled();
    expect(said()).toBe(sentence);
  });

  it('a fetch that fails is said, and the next press tries again', async () => {
    const fetcher = answer(200, { prompt: PROMPT });
    fetcher.mockRejectedValueOnce(new Error('offline'));
    await draw(fetcher);
    await press();
    expect(said()).toBe(SAY.failed);
    expect(writeText).not.toHaveBeenCalled();
    await press();
    expect(said()).toBe(SAY.copied);
  });

  it('a browser that refuses the clipboard, or has none, is told so', async () => {
    await draw(answer(200, { prompt: PROMPT }));
    writeText.mockRejectedValueOnce(new Error('denied'));
    await press();
    expect(said()).toBe(SAY.refused);
    clipboard(undefined);
    await press();
    expect(said()).toBe(SAY.refused);
  });

  it('a second press while the first is in flight fetches nothing more', async () => {
    let finish: (r: Response) => void = () => undefined;
    const fetcher = vi.fn(
      (_url: string, _init?: RequestInit) => new Promise<Response>((done) => (finish = done)),
    );
    await draw(fetcher);
    await press();
    expect(said()).toBe(SAY.copying);
    await press();
    expect(fetcher).toHaveBeenCalledTimes(1);
    await act(async () => finish(new Response(JSON.stringify({ prompt: PROMPT }))));
    expect(writeText).toHaveBeenCalledTimes(1);
  });
});
