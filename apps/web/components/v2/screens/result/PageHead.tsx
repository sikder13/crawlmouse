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
  section,
  note,
}: {
  domain: string;
  overview: string;
  title: string;
  /** A page under a tab (the link map, a fix) names that tab between the site and itself. */
  section?: { title: string; href: string };
  /** A fact after the page's name, such as how long the audit is kept. */
  note?: string | null;
}) {
  return (
    <nav className={styles.crumb} aria-label="Breadcrumb">
      <ol>
        <li>
          <a href={overview} className={styles.site}>
            {domain}
          </a>
        </li>
        {section ? (
          <li>
            <a href={section.href}>{section.title}</a>
          </li>
        ) : null}
        <li>
          <span aria-current="page">{title}</span>
          {note ? <span className={styles.note}>· {note}</span> : null}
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
