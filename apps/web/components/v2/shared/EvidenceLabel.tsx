import type { Evidence } from '../../../lib/v2/view/timeline-day';
import styles from './EvidenceLabel.module.css';

export type { Evidence };

export const EVIDENCE: Readonly<Record<Evidence, { name: string; meaning: string }>> = {
  declared: {
    name: 'Declared',
    meaning: "Your site's own rules, robots.txt, a meta tag or a header.",
  },
  simulated: {
    name: 'Simulated',
    meaning: "We sent a request carrying the crawler's name and recorded the answer.",
  },
  observed: {
    name: 'Observed',
    meaning: 'A real visit, verified from your logs. Coming; nothing shows this yet.',
  },
};

/** The label of how a result was seen; `explain` writes what the label means beside it. */
export function EvidenceLabel({ kind, explain = false }: { kind: Evidence; explain?: boolean }) {
  const { name, meaning } = EVIDENCE[kind];
  return (
    <span className={styles.evidence} data-v2-evidence={kind}>
      <span className={styles.label}>{name}</span>
      {explain ? <span className={styles.meaning}>{meaning}</span> : null}
    </span>
  );
}
