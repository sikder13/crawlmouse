import { Button } from '../../Button';
import { Card } from '../../Card';
import { Heading } from '../../Heading';
import {
  FIX_PROOF_CARD_COPY as C,
  type FixProofCardView,
  type FixProofPreviewView,
  type PageOutcome,
} from '../../../../lib/v2/view/fix-proof-card';
import { FIX_WORKSPACE_COPY as W } from '../../../../lib/v2/copy/fix-workspace';
import { LiveActions } from '../account/LiveActions';
import layout from '../../layout.module.css';
import styles from './FixScreen.module.css';
import { RetestButton, type RetestOffer } from './RetestButton';

const ORDER: PageOutcome[] = ['passed', 'failed', 'unavailable'];
const LIST_NAME: Record<PageOutcome, string> = {
  passed: C.passed,
  failed: C.failedList,
  unavailable: C.unavailableList,
};

/** The proof before any retest: what will be compared, and that nothing is proven yet. */
export function FixProofPreview({ preview }: { preview: FixProofPreviewView }) {
  const { before } = preview;
  return (
    <Card as="section" className={styles.card} data-v2-addition="" data-v2-fix-proof-preview="">
      <Heading level={2} size="s">
        {W.preview.title}
      </Heading>
      <p className={styles.body}>{W.preview.line}</p>
      <dl className={`${styles.body} ${styles.facts}`}>
        <dt>{C.rule}</dt>
        <dd>{preview.rule}</dd>
        <dt>{C.where}</dt>
        <dd>{preview.where}</dd>
        <dt>{C.before}</dt>
        <dd>{`${before.at} · ${before.value}`}</dd>
        <dt>{C.after}</dt>
        <dd>{W.preview.after}</dd>
      </dl>
    </Card>
  );
}

/**
 * S-14: the fix proof card, on a kept audit's fix page once the fix has been marked done or
 * re-checked. It names the rule and where it was, the before and after with their times, and the
 * retested pages as passed, failed and unavailable, each with its count. It says resolved only when
 * a re-check confirmed the fix. On Free, a proof past the site's one shows the plan's line instead.
 * `retest` offers Retest again where the fix can be retested.
 */
export function FixProofCard({
  card,
  retest,
}: {
  card: FixProofCardView;
  retest: RetestOffer | null;
}) {
  return (
    <Card
      as="section"
      className={styles.card}
      data-v2-addition=""
      data-v2-fix-proof-card=""
      data-v2-proof-outcome={card.outcome}
    >
      <Heading level={2} size="s">
        {card.title}
      </Heading>
      {card.locked ? (
        <>
          <p className={styles.body}>{card.locked.line}</p>
          <Button href={card.locked.action.href} className={styles.cardAction}>
            {card.locked.action.label}
          </Button>
        </>
      ) : (
        <>
          <p className={styles.body} role="status">
            <strong>{card.outcomeLine}</strong>
          </p>
          <dl className={styles.body}>
            <dt>{C.rule}</dt>
            <dd>{card.rule}</dd>
            <dt>{C.where}</dt>
            <dd>{card.where}</dd>
            <dt>{C.before}</dt>
            <dd>
              {card.before.at ? `${card.before.at} · ${card.before.value}` : card.before.value}
            </dd>
            {card.after ? (
              <>
                <dt>{C.after}</dt>
                <dd>{`${card.after.at} · ${card.after.value}`}</dd>
              </>
            ) : null}
          </dl>
          {card.after ? (
            <>
              <p className={styles.body}>{C.counts(card.counts)}</p>
              {ORDER.map((k) => {
                const rows = card.pages.filter((p) => p.outcome === k);
                return rows.length ? (
                  <div key={k} data-v2-proof-list={k}>
                    <p className={styles.body}>
                      <strong>{`${LIST_NAME[k]} (${card.counts[k]})`}</strong>
                    </p>
                    <ul className={styles.body}>
                      {rows.map((p) => (
                        <li key={p.url}>
                          <span className={styles.mono}>{p.url}</span>
                          {` · ${p.note}`}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null;
              })}
              {card.more > 0 ? <p className={styles.footnote}>{C.more(card.more)}</p> : null}
            </>
          ) : null}
        </>
      )}
      {retest ? (
        <div className={`${layout.row} ${styles.cardAction}`}>
          <LiveActions>
            <RetestButton offer={retest} />
          </LiveActions>
        </div>
      ) : null}
    </Card>
  );
}
