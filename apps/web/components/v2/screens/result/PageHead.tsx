import type { ReactNode } from 'react';
import { AuditLink } from './AuditPage';
import styles from './PageHead.module.css';

export interface Crumb {
  label: string;
  /** Omitted on the page the reader is on. */
  href?: string;
}

/**
 * The audit page's head (v2-audit-overview.html, v2-audit-sections.html): the breadcrumb, and the
 * page's two actions at its right. The actions are the header's former Share and Re-run links, the
 * same `AuditLinks` routes under the approved file's words; an audit page with no route for one
 * draws nothing for it, as before.
 */
export function PageHead({ crumbs, signedIn }: { crumbs: Crumb[]; signedIn: boolean }) {
  return (
    <nav className={styles.crumb} aria-label="Breadcrumb">
      <ol>
        {crumbs.map((c) => (
          <li key={c.label}>
            {c.href ? <a href={c.href}>{c.label}</a> : <span aria-current="page">{c.label}</span>}
          </li>
        ))}
      </ol>
      <div className={styles.pact}>
        <AuditLink to="share" size="sm">
          Create a public link
        </AuditLink>
        <AuditLink to="rerun" size="sm">
          {signedIn ? 'Run a check now' : 'Start the audit'}
        </AuditLink>
      </div>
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
