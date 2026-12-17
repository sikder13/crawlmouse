import { CtaButton } from '../../CtaButton';
import { Button } from '../../Button';
import { Card } from '../../Card';
import { Grade } from '../../Grade';
import { Heading } from '../../Heading';
import { PageShell } from '../../PageShell';
import { Table } from '../../Table';
import { VisuallyHidden } from '../../VisuallyHidden';
import { LOG_IN, MARKETING_NAV } from '../../footer-links';
import type { AgenciesView } from '../../../../lib/v2/view/agencies';
import { AuditForm } from '../home/AuditForm';
import { Capability, ComingMark } from './Capability';
import layout from '../../layout.module.css';
import styles from './AgenciesScreen.module.css';

/** How the prospect's audit is started: the home's form, live or (the preview) posting nowhere, or a link home. */
export type ProspectAudit = 'live' | 'preview' | 'home-link';

/**
 * For agencies (Final-Agencies, CC-29 D4), drawn to D2's v2-pages.html: the free check pages' top,
 * the prospect card, the one-pager preview on its paper, then the plans, stacked. The one orange
 * element is the trial button (DESIGN-LOCK §6: "For agencies → the trial button"); the prospect's
 * audit form is the home's, neutral, and so is "Compare all plans". Every
 * piece of copy that names a capability carries it (`Capability`), and the one-pager preview as a
 * whole carries its own.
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

        {/* The one-pager names `agency_white_label` and `agency_domain`: with either hidden
            (`op.hidden`), the section is not rendered. */}
        {op.hidden ? null : (
          <section
            className={`${layout.wrap} ${styles.sec}`}
            data-capability={op.capabilities.join(' ')}
          >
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
        )}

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
      </main>
    </PageShell>
  );
}
