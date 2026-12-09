import { CrawlmouseMark } from '../icons/CrawlmouseMark';
import styles from './PageShell.module.css';

/** The brand: the CrawlmouseMark and the crawl + orange mouse wordmark, linking home. */
/**
 * `repeat`: a second copy of the logo on the same page (the signed-in top bar's, shown on a phone
 * where the rail is closed). It is drawn and clickable, but neither focused nor announced, so the
 * page names one home link; the rail's copy is reached through the menu.
 */
export function BrandLink({ repeat = false }: { repeat?: boolean } = {}) {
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
