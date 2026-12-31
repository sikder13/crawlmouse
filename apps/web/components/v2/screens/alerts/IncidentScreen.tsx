import type { ReactNode } from 'react';
import { Button } from '../../Button';
import { Card } from '../../Card';
import { VisuallyHidden } from '../../VisuallyHidden';
import { INCIDENTS_COPY as COPY, INCIDENTS_TABLES } from '../../../../lib/v2/copy/incidents';
import type { Notice } from '../../../../lib/v2/copy/settings-notices';
import type { IncidentView } from '../../../../lib/v2/view/incidents';
import { AccountFrame } from '../account/AccountFrame';
import shared from '../account/AccountScreen.module.css';
import { CardHead } from '../account/parts';
import { HeadlineCard } from '../dashboard-pro/ProDashboardScreen';
import { NoticeLine } from '../settings/NoticeLine';
import { PillNote, StackedTable, UnsavedControls } from './AlertParts';
import { headCard } from './AlertsTabs';
import styles from './Incidents.module.css';

/**
 * One incident (issue #646): the headline card with its three buttons, "Open the fix" the orange
 * one; the five parts and how it was seen; robots.txt before and after; who was told, and when.
 *
 * `confirm` is the answer the address asks to confirm (`IncidentConfirm`), under the headline. While
 * it is `asking`, the links to the confirmations are not shown. Once answered it asks nothing, and
 * stays in its place to say what was saved.
 */
export function IncidentScreen({
  data,
  notice = null,
  confirm = null,
  asking = Boolean(confirm),
}: {
  data: IncidentView;
  notice?: Notice | null;
  confirm?: ReactNode;
  asking?: boolean;
}) {
  const T = INCIDENTS_TABLES.steps;
  const answers = asking ? [] : (data.answers ?? []);
  // The incident's verdicts vouch each "blocked" on the page (FACTS I2).
  const verdicts = data.head.verdicts.join(' ') || undefined;
  return (
    <AccountFrame shell={data.shell} currentIs="location">
      <nav aria-label="Breadcrumb" className={styles.crumb}>
        <a className={styles.lnk} href={data.back.href}>
          {data.back.label}
        </a>
        <span aria-hidden="true">/</span>
        <span aria-current="page" className={styles.host}>
          {data.host}
        </span>
      </nav>
      <NoticeLine notice={notice} />
      <div data-v2-verdicts={verdicts}>
        <HeadlineCard h={headCard(data.head, 'incident')}>
          {data.controls.length ? (
            <UnsavedControls controls={data.controls} />
          ) : answers.length ? (
            answers.map((a) => (
              <Button key={a.href} href={a.href}>
                {a.label}
              </Button>
            ))
          ) : null}
        </HeadlineCard>
      </div>
      {confirm}

      <Card as="section" className={shared.panel}>
        <CardHead title={COPY.partsTitle} />
        {data.empty ? (
          <p className={styles.empty}>{data.empty}</p>
        ) : (
          <dl className={styles.parts} data-v2-verdicts={verdicts}>
            {data.parts.map((p) => (
              <div key={p.key} id={p.key} tabIndex={-1} data-v2-part={p.key}>
                <dt>{p.label}</dt>
                <dd>{p.text}</dd>
              </div>
            ))}
          </dl>
        )}
      </Card>

      {data.robots.length ? (
        <Card as="section" className={shared.panel}>
          <CardHead title={COPY.robotsTitle} />
          <div className={styles.robots}>
            {data.robots.map((r) => (
              <figure key={r.label}>
                <figcaption>
                  <b>{r.label}</b>, {r.at}
                </figcaption>
                <pre>
                  {r.lines.map((l, i) => (
                    <span key={i} className={l.added ? styles.added : undefined}>
                      {l.added ? (
                        <>
                          <VisuallyHidden>{COPY.added}</VisuallyHidden>
                          <span aria-hidden="true">+ </span>
                        </>
                      ) : null}
                      {l.text}
                      {'\n'}
                    </span>
                  ))}
                </pre>
              </figure>
            ))}
          </div>
        </Card>
      ) : null}

      {data.steps.length ? (
        <Card as="section" className={shared.panel}>
          <CardHead title={COPY.stepsTitle} />
          {data.stepsNote ? <p className={styles.empty}>{data.stepsNote}</p> : null}
          <div data-v2-verdicts={verdicts}>
            <StackedTable
              label={T.label}
              columns={T.columns}
              rowHeader={1}
              rows={data.steps.map((s) => ({
                key: s.key,
                cells: [
                  s.at,
                  s.what,
                  s.to,
                  <PillNote key="r" pill={s.result} note={s.resultNote} />,
                ],
              }))}
            />
          </div>
        </Card>
      ) : null}
    </AccountFrame>
  );
}
