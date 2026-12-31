// @vitest-environment jsdom
/**
 * The site page's "Open the latest audit" and the crawler access page's "Back to overview" go
 * straight to `/audit/[id]/overview` through the client router (#773): not to `/audit/[id]`, which
 * answers with a redirect, and not by a document load.
 */
import { RouterContext } from 'next/dist/shared/lib/router-context.shared-runtime';
import type { NextRouter } from 'next/router';
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { LiveActions } from '../../components/v2/screens/account/LiveActions';
import { AccessScreen } from '../../components/v2/screens/segment/AccessScreen';
import { SiteHead } from '../../components/v2/screens/site/SiteHeads';
import { fixture } from '../../lib/v2/fixtures';
import { auditHrefs } from '../../lib/v2/view/audit-hrefs';
import { accessView } from '../../lib/v2/view/segment/access';
import { siteView } from '../../lib/v2/view/site';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const bad = fixture('bad-site');
const ACCOUNT = 'a0000000-0000-4000-8000-000000000001';
const SITE = '50000000-0000-4000-8000-000000000001';
/** example-outfitter.com's newest result at the fixture's as_of, and its overview written out. */
const CHECK = 'c0000000-0000-4000-8000-000000000006';
const OVERVIEW = '/audit/c0000000-0000-4000-8000-000000000006/overview';

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
});

/** Draws `el` under a router that records where it is sent, and clicks the link named `label`. */
function clickLink(el: ReactElement, label: string, init: MouseEventInit = {}) {
  const pushed: string[] = [];
  const fetchedAhead: string[] = [];
  const router = {
    push: async (href: string) => void pushed.push(href),
    prefetch: async (href: string) => void fetchedAhead.push(href),
  } as unknown as NextRouter;
  const host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(<RouterContext.Provider value={router}>{el}</RouterContext.Provider>));
  const links = [...host.querySelectorAll('a')].filter((a) => a.textContent === label);
  expect(links).toHaveLength(1);
  // A click the browser is left to follow is a document load. jsdom cannot follow one.
  let handled = false;
  const listen = (e: Event) => {
    handled = e.defaultPrevented;
    e.preventDefault();
  };
  document.addEventListener('click', listen);
  act(
    () =>
      void links[0]!.dispatchEvent(
        new MouseEvent('click', { bubbles: true, cancelable: true, ...init }),
      ),
  );
  document.removeEventListener('click', listen);
  return { href: links[0]!.getAttribute('href'), handled, pushed, fetchedAhead };
}

const sitePage = () => (
  <LiveActions>
    <SiteHead header={siteView(bad, { accountId: ACCOUNT, now: bad.as_of }, SITE).header} />
  </LiveActions>
);
const accessPage = () => (
  <LiveActions>
    <AccessScreen data={accessView(bad, CHECK, { hrefs: auditHrefs(CHECK) })} />
  </LiveActions>
);

describe.each([
  ['the site page', 'Open the latest audit', sitePage],
  ['the crawler access page', 'Back to overview', accessPage],
])('%s: %s', (_page, label, screen) => {
  it('goes to the overview’s own address through the client router', () => {
    expect(clickLink(screen(), label)).toEqual({
      href: OVERVIEW,
      handled: true,
      pushed: [OVERVIEW],
      fetchedAhead: [],
    });
  });

  it('still opens in a new tab with the modifier key, which the browser follows', () => {
    expect(clickLink(screen(), label, { ctrlKey: true })).toMatchObject({
      handled: false,
      pushed: [],
    });
  });
});
