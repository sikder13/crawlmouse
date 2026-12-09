import { PageShell } from '../../PageShell';
import type { RecipientLinkPageView } from '../../../../lib/v2/agency/schedules-link-view';
import { AcceptForm } from '../invite/AcceptForm';
import styles from './RecipientLinkScreen.module.css';

/**
 * Where a client report's confirmation link and pause link land, on D2's recipient card
 * (`research/v2-public-report.html`, screens 18 to 24): what the button will do, and the one
 * button; under a rule, the button that stops the requests for good; and who sent it. Once pressed,
 * or for a link that cannot be used, it says so and offers nothing.
 */
export function RecipientLinkScreen({ data }: { data: RecipientLinkPageView }) {
  return (
    <PageShell>
      <main className={styles.main}>
        <section className={styles.card}>
          <h1>{data.title}</h1>
          {data.lines.map((line) => (
            <p key={line} role={data.state === 'done' ? 'status' : undefined}>
              {line}
            </p>
          ))}
          {data.act ? (
            <div className={styles.acts}>
              <AcceptForm action={data.act.action} label={data.act.label} />
            </div>
          ) : null}
          {data.also ? (
            <div className={styles.also}>
              <p>{data.also.line}</p>
              <AcceptForm
                action={data.also.action}
                label={data.also.label}
                fields={{ from: data.also.from }}
                quiet
              />
            </div>
          ) : null}
          {data.footnote ? <p className={styles.footnote}>{data.footnote}</p> : null}
        </section>
      </main>
    </PageShell>
  );
}
