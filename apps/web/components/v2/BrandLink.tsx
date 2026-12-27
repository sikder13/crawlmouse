import Link from 'next/link';
import { CrawlmouseMark } from '../icons/CrawlmouseMark';
import styles from './PageShell.module.css';

/** The brand: the CrawlmouseMark and the crawl + orange mouse wordmark, linking home. */
export function BrandLink({
  repeat = false,
  app = false,
}: {
  /**
   * Inside the signed-in shell: the logo goes to the dashboard rather than the home page, and is
   * named for it. The home page is the account menu's last item there.
   */
  app?: boolean;
  /**
   * A second copy on the same page (the signed-in top bar's, shown on a phone where the rail is
   * closed): drawn and clickable, but neither focused nor announced, so the page names one home
   * link. The rail's copy is reached through the menu.
   */
  repeat?: boolean;
} = {}) {
  const props = {
    className: styles.brand,
    'aria-label': app ? 'Crawlmouse dashboard' : 'Crawlmouse home',
    ...(repeat ? { 'aria-hidden': true, tabIndex: -1 } : {}),
  };
  const mark = (
    <>
      <CrawlmouseMark size={24} className={styles.mark} />
      <span className={styles.wordmark} data-v2-wordmark="">
        crawl<span className={styles.wordmarkMouse}>mouse</span>
      </span>
    </>
  );
  // In the signed-in shell it is one of the sidebar's links, so it changes page as they do, without
  // reloading the document.
  return app ? (
    <Link href="/dashboard" {...props}>
      {mark}
    </Link>
  ) : (
    <a href="/" {...props}>
      {mark}
    </a>
  );
}
