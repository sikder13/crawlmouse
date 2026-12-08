import { useId, type ReactNode } from 'react';
import styles from './ReasonCard.module.css';

export interface ReasonCardRow {
  term: string;
  text: ReactNode;
}

/**
 * The card beside an error or a 404 (D2's v2-404.html, `.ecard`): a heading and a list of short
 * terms, each with one sentence. A section named by its heading, so a reader can jump to it.
 */
export function ReasonCard({ title, rows }: { title: string; rows: readonly ReasonCardRow[] }) {
  const id = useId();
  return (
    <section className={styles.card} aria-labelledby={id}>
      <h2 id={id} className={styles.title}>
        {title}
      </h2>
      <dl className={styles.rows}>
        {rows.map((row) => (
          <div key={row.term} className={styles.row}>
            <dt className={styles.term}>{row.term}</dt>
            <dd className={styles.text}>{row.text}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
