import { CtaButton } from '../../CtaButton';
import { Button } from '../../Button';
import { Card } from '../../Card';
import { Grade } from '../../Grade';
import { Heading } from '../../Heading';
import { PageShell } from '../../PageShell';
import { StatusPill } from '../../StatusPill';
import { Table } from '../../Table';
import { VisuallyHidden } from '../../VisuallyHidden';
import { LOG_IN, MARKETING_NAV } from '../../footer-links';
import { TODAY_COPY } from '../../../../lib/v2/copy/agency-today';
import type { AgenciesView } from '../../../../lib/v2/view/agencies';
import { AuditForm } from '../home/AuditForm';
import { Capability, ComingMark } from './Capability';
import layout from '../../layout.module.css';
import styles from './AgenciesScreen.module.css';

/** How the prospect's audit is started: the home's form, live or (the preview) posting nowhere, or a link home. */
export type ProspectAudit = 'live' | 'preview' | 'home-link';

/** The Today board of the example clients, in the frame the one-pager's preview has. */
function TodayExample({
  today,
  comingLabel,
}: {
  today: NonNullable<AgenciesView['today']>;
  comingLabel: string;
}) {
  const C = TODAY_COPY.columns;
  return (
    <section
      className={`${layout.wrap} ${styles.sec}`}
      data-capability={today.title.capabilities.join(' ')}
      data-v2-agc-today=""
    >
      <Card className={styles.flush}>
        <div className={styles.cardHead}>
          <div>
            <Heading level={2} size="s">
              <Capability item={today.title} comingLabel={comingLabel} />
            </Heading>
            <Capability
              as="div"
              item={today.sub}
              comingLabel={comingLabel}
              className={styles.small}
            />
          </div>
          <span className={styles.micro}>{today.label}</span>
        </div>
        <Table
          label={TODAY_COPY.tableLabel}
          rowHeader
          className={styles.today}
          columns={[
            { header: C.site },
            { header: C.result },
            { header: C.what },
            { header: C.since },
            { header: C.told },
          ]}
          rows={today.rows.map((r) => ({
            key: r.key,
            cells: [
              r.host,
              <span key="r" className={styles.result}>
                <StatusPill state={r.result.state}>{r.result.label}</StatusPill>
              </span>,
              // The sentence may say "blocked": the verdicts it rests on go with it (FACTS I2).
              <span key="w" data-v2-verdicts={r.verdicts.join(' ')}>
                {r.what}
              </span>,
              r.since,
              r.told,
            ],
          }))}
        />
      </Card>
    </section>
  );
}

/**
 * For agencies (Final-Agencies, CC-29 D4), drawn to D2's v2-pages.html: the free check pages' top,
 * the prospect card, the one-pager preview on its paper, then the plans, stacked. With the Today board
 * on for everyone, the board's example comes first and the one-pager last. The one orange element is
 * the trial button (DESIGN-LOCK §6: "For agencies → the trial button"); the prospect's audit form is
 * the home's, neutral, and so is "Compare all plans". Every piece of copy that names a capability
 * carries it (`Capability`), and the one-pager preview as a whole carries its own.
 */
export function AgenciesScreen({
  data,
  audit = 'preview',
}: {
  data: AgenciesView;
  audit?: ProspectAudit;
}) {
  const c = data.comingLabel;
  const op = data.onePager;
  // The one-pager names `agency_white_label` and `agency_domain`: with either hidden (`op.hidden`), the
  // section is not rendered. The Today board's example takes its place, and it then ends the page.
  const onePager = op.hidden ? null : (
    <section className={`${layout.wrap} ${styles.sec}`} data-capability={op.capabilities.join(' ')}>
      <Card className={styles.flush}>
        <div className={styles.cardHead}>
          <div>
            <Heading level={2} size="s">
              <Capability item={op.title} comingLabel={c} />
            </Heading>
            <Capability as="div" item={op.sub} comingLabel={c} className={styles.small} />
          </div>
          <span className={styles.micro}>{op.label}</span>
        </div>
        <div className={styles.paper}>
          <Card className={styles.onePager}>
            <div className={styles.between}>
              <span className={styles.agency}>
                <span className={styles.logo} aria-hidden="true" />
                {op.agency}
              </span>
              <span className={styles.micro}>{op.meta}</span>
            </div>
            <Heading level={3} size="m">
              {op.heading}
            </Heading>
            <div className={styles.grades}>
              {op.grades.map((g) =>
                g.withheld ? (
                  <Grade key={g.label} label={g.label} withheld />
                ) : (
                  <Grade
                    key={g.label}
                    label={g.label}
                    letter={g.letter ?? undefined}
                    score={g.score ?? undefined}
                    tone={g.tone}
                  />
                ),
              )}
            </div>
            <Table
              label={op.fixesCaption}
              className={styles.fixes}
              headersHidden
              columns={[
                { header: 'Number', mono: true, muted: true },
                { header: 'Fix' },
                { header: 'Estimated effect', numeric: true, mono: true },
              ]}
              rows={op.fixes.map((f) => ({ key: f.key, cells: [f.n, f.title, f.points] }))}
            />
            <div className={`${styles.micro} ${styles.opFoot}`}>
              <div>{op.estimates}</div>
              <div>{op.footer}</div>
            </div>
          </Card>
        </div>
      </Card>
    </section>
  );
  return (
    <PageShell
      nav={MARKETING_NAV}
      footerLineMark={data.footerComing ? <ComingMark label={data.footerComing} /> : null}
      actions={
        <Button variant="quiet" href={LOG_IN.href}>
          {LOG_IN.label}
        </Button>
      }
    >
      <main className={styles.page}>
        <section className={layout.wrap}>
          <div className={styles.top} data-v2-agc-top="">
            <Heading level={1} size="xl">
              {data.h1}
            </Heading>
            {data.hero.map((item) => (
              <Capability
                key={item.text}
                as="p"
                item={item}
                comingLabel={c}
                className={styles.sub}
              />
            ))}
            <div className={styles.trialRow}>
              <span data-capability={data.trial.capabilities.join(' ')}>
                <CtaButton
                  variant="primary"
                  size="lg"
                  href={data.trial.href}
                  ctaId="agency_trial"
                  location="agencies"
                >
                  {data.trial.text}
                </CtaButton>
              </span>
              {data.opensSoon ? (
                <span className={styles.trialNote}>
                  {data.opensSoon.before}{' '}
                  <a href={`mailto:${data.opensSoon.address}`}>{data.opensSoon.address}</a>{' '}
                  {data.opensSoon.after}
                </span>
              ) : (
                <Capability item={data.trialNote} comingLabel={c} className={styles.trialNote} />
              )}
            </div>
          </div>
        </section>

        <section className={`${layout.wrap} ${styles.first}`} data-v2-agc-prospect="">
          <Card tone="sunken" className={styles.prospect}>
            <div>
              <Capability
                as="div"
                item={data.prospect.title}
                comingLabel={c}
                className={styles.prospectTitle}
              />
              {data.prospect.lines.map((item) => (
                <Capability
                  key={item.text}
                  as="div"
                  item={item}
                  comingLabel={c}
                  className={styles.small}
                />
              ))}
            </div>
            {audit === 'home-link' ? (
              <Button href="/">{data.prospect.homeLink}</Button>
            ) : (
              <AuditForm
                fieldId="url"
                label={data.prospect.formLabel}
                primary={false}
                start={audit === 'live'}
                className={styles.form}
              />
            )}
          </Card>
        </section>

        {data.today ? <TodayExample today={data.today} comingLabel={c} /> : onePager}

        <section className={`${layout.wrap} ${styles.sec} ${styles.plans}`} data-v2-agc-plans="">
          <Card className={styles.flush}>
            <div className={styles.cardHead}>
              <Heading level={2} size="s">
                {data.compare.title}
              </Heading>
            </div>
            <Table
              label={data.compare.title}
              columns={[
                { header: <VisuallyHidden>{data.compare.columns[0]}</VisuallyHidden> },
                { header: data.compare.columns[1], numeric: true },
                { header: data.compare.columns[2], numeric: true },
              ]}
              rows={data.compare.rows.map((r) => {
                const tag = r.label.capabilities.join(' ');
                return {
                  key: r.key,
                  cells: [
                    <Capability key="l" item={r.label} comingLabel={c} />,
                    <span key="p" data-capability={tag} className={styles.mono}>
                      {r.pro}
                    </span>,
                    <span key="a" data-capability={tag}>
                      {r.agency}
                    </span>,
                  ],
                };
              })}
            />
          </Card>
          <div className={styles.stack}>
            <Card className={styles.padded}>
              <Heading level={2} size="s">
                {data.uses.title}
              </Heading>
              <ol className={styles.steps}>
                {data.uses.steps.map((item) => (
                  <Capability key={item.text} as="li" item={item} comingLabel={c} />
                ))}
              </ol>
            </Card>
            <Card className={styles.padded}>
              <Heading level={2} size="s">
                {data.cost.title}
              </Heading>
              {data.cost.lines.map((item) => (
                <Capability
                  key={item.text}
                  as="p"
                  item={item}
                  comingLabel={c}
                  className={styles.costLine}
                />
              ))}
              <Button href={data.cost.compare.href}>{data.cost.compare.label}</Button>
            </Card>
          </div>
        </section>
        {data.today ? onePager : null}
      </main>
    </PageShell>
  );
}
