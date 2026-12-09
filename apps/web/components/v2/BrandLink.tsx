import { CrawlmouseMark } from '../icons/CrawlmouseMark';
import styles from './PageShell.module.css';

/** The brand: the CrawlmouseMark and the crawl + orange mouse wordmark, linking home. */
export function BrandLink({
  repeat = false,
}: {
  /**
   * A second copy on the same page (the signed-in top bar's, shown on a phone where the rail is
   * closed): drawn and clickable, but neither focused nor announced, so the page names one home
   * link. The rail's copy is reached through the menu.
   */
  repeat?: boolean;
} = {}) {
  return (
    <a
      href="/"
      className={styles.brand}
      aria-label="Crawlmouse home"
      {...(repeat ? { 'aria-hidden': true, tabIndex: -1 } : {})}
    >
      <CrawlmouseMark size={24} className={styles.mark} />
      <span className={styles.wordmark} data-v2-wordmark="">
        crawl<span className={styles.wordmarkMouse}>mouse</span>
      </span>
    </a>
  );
}
