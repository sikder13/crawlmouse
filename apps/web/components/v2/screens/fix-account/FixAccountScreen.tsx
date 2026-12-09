import { Card } from '../../Card';
import { FIX_ACCOUNT_COPY as COPY } from '../../../../lib/v2/copy/fix-account';
import type { FixAccountPage } from '../../../../lib/v2/view/fix-account';
import { AccountFrame } from '../account/AccountFrame';
import { ActionControl } from '../account/ActionControl';
import { PacketCard } from '../fix/FixScreen';
import styles from './FixAccountScreen.module.css';

/** Where the steps are not shown: a closed fix, or one behind the Pro wall. */
function StepsNote({ heading, body }: { heading: string | null; body: string }) {
  return (
    <Card as="section" className={styles.steps} data-v2-fix-steps="">
      <h2 className={styles.stepsTitle}>{COPY.steps}</h2>
      {heading ? <p className={styles.wallHeading}>{heading}</p> : null}
      <p className={styles.note}>{body}</p>
    </Card>
  );
}

/**
 * The signed-in fix page (d1/research/v2-fix.html): the account's rail, the head that says where the
 * fix stands and its one action, then the steps as the fix page writes them.
 */
export function FixAccountScreen({ data }: { data: FixAccountPage }) {
  const { shell, head, fix, closed, facts, next } = data;
  return (
    <AccountFrame shell={shell} currentIs="location">
      <div className={styles.page}>
        <Card as="section" className={styles.head} data-v2-fix-head={head.screen}>
          <div className={styles.say}>
            <div className={styles.crumb}>{head.crumb}</div>
            <h1 className={styles.title}>{head.title}</h1>
            {head.body ? <p className={styles.body}>{head.body}</p> : null}
            {head.primary ? (
              <div className={styles.actions}>
                <ActionControl action={head.primary} size="md" />
              </div>
            ) : null}
          </div>
          <dl className={styles.facts} aria-label={facts.title} data-v2-fix-facts="">
            <div className={styles.factsTitle} aria-hidden="true">
              {facts.title}
            </div>
            {facts.rows.map((r) => (
              <div key={r.label} className={styles.fact}>
                <dt>
                  <span className={styles.factLabel}>{r.label}</span>
                  {r.note ? <span className={styles.factSub}>{r.note}</span> : null}
                </dt>
                <dd>{r.value}</dd>
              </div>
            ))}
          </dl>
        </Card>
        {closed ? (
          <StepsNote heading={null} body={closed} />
        ) : fix.kind === 'open' ? (
          <div data-v2-fix-packet="">
            <PacketCard data={fix} />
          </div>
        ) : fix.kind === 'locked' ? (
          <StepsNote heading={COPY.wallHeading} body={COPY.wallBody} />
        ) : null}
        {next ? (
          <p className={styles.next} data-v2-fix-next="">
            <a href={next.href}>{next.label}</a>
          </p>
        ) : null}
      </div>
    </AccountFrame>
  );
}
