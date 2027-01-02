/**
 * A notice says what the reader's last action did. One that came in the page's address (`?notice=`)
 * would stay while the reader acts again on the same page, with a control that posts from the browser
 * and does not load another page. Such a control calls `newAction` first: the notice leaves the page,
 * and its part of the address, so a reload does not bring it back.
 */
const NEW_ACTION = 'crawlmouse:new-action';

export function newAction(): void {
  const url = new URL(window.location.href);
  if (url.searchParams.has('notice')) {
    url.searchParams.delete('notice');
    url.searchParams.delete('next');
    window.history.replaceState(
      window.history.state,
      '',
      `${url.pathname}${url.search}${url.hash}`,
    );
  }
  window.dispatchEvent(new Event(NEW_ACTION));
}

/** Runs `then` at each new action until the returned function is called. */
export function onNewAction(then: () => void): () => void {
  window.addEventListener(NEW_ACTION, then);
  return () => window.removeEventListener(NEW_ACTION, then);
}
