import type { HTMLAttributes } from 'react';
import styles from './Facts.module.css';

export interface FactRowView {
  label: string;
  value: string;
  note: string | null;
}

/**
 * The card of facts beside a page's head (v2-site.html, v2-fix.html): a small title, then each fact's
 * label, its note under it, and its value. The title names the list for a screen reader.
 */
export function Facts({
  title,
  rows,
  ...rest
}: { title: string; rows: readonly FactRowView[] } & Omit<
  HTMLAttributes<HTMLDListElement>,
  'title'
>) {
  return (
    <dl {...rest} className={styles.facts} aria-label={title}>
      <div className={styles.title} aria-hidden="true">
        {title}
      </div>
      {rows.map((r) => (
        <div key={r.label} className={styles.fact}>
          <dt>
            <span className={styles.label}>{r.label}</span>
            {r.note ? <span className={styles.sub}>{r.note}</span> : null}
          </dt>
          <dd>{r.value}</dd>
        </div>
      ))}
    </dl>
  );
}
