/**
 * Reloads the page at its own address: the last-resort error page's Try again (D2's v2-404.html,
 * screen 7). Its own module so a test can stand in for it; jsdom cannot reload a page.
 */
export function reloadPage(): void {
  window.location.reload();
}
