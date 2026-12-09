import type { ReactNode } from 'react';
import styles from './PageHead.module.css';

/**
 * The audit page's crumb (d1/092, access.html `.crumb`): the site in the data face, then the page
 * it is on. The site links back to the audit's overview.
 */
export function PageHead({
  domain,
  overview,
  title,
}: {
  domain: string;
  overview: string;
  title: string;
}) {
  return (
    <nav className={styles.crumb} aria-label="Breadcrumb">
      <ol>
        <li>
          <a href={overview} className={styles.site}>
            {domain}
          </a>
        </li>
        <li>
          <span aria-current="page">{title}</span>
        </li>
      </ol>
    </nav>
  );
}

/** The meta line above a page's headline: dot-separated facts. */
export function MetaLine({ items }: { items: ReactNode[] }) {
  return (
    <ul className={styles.meta}>
      {items.map((item, i) => (
        <li key={i}>{item}</li>
      ))}
    </ul>
  );
}
