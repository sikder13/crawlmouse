import { Fragment } from 'react';
import { Card } from '../../Card';
import { Table } from '../../Table';
import type { SettingsView } from '../../../../lib/v2/view/settings';
import { ActionControl } from '../account/ActionControl';
import { CardHead } from '../account/parts';
import shared from '../account/AccountScreen.module.css';
import styles from './SettingsScreen.module.css';

/**
 * The plan card: the plan and its days, usage against the limits, the Keep, the prices and the
 * terms. Settings carries it beside the account's forms; Settings › Plan carries it alone. Both pass
 * the frame `planOnPage`, so it is the page's one plan card.
 */
export function PlanCard({
  plan,
  columns: C,
}: {
  plan: SettingsView['plan'];
  columns: SettingsView['columns'];
}) {
  return (
    <Card as="section" className={shared.panel}>
      <CardHead large title={plan.title} />
      <div className={styles.plan} data-v2-plan-card="">
        <div className={styles.planHead}>
          <span className={styles.planName}>{plan.name}</span>
          {plan.left ? <span className={shared.mono}>{plan.left}</span> : null}
        </div>
        {plan.note ? <div className={styles.hint}>{plan.note}</div> : null}
        <Table
          label={plan.usageLabel}
          headersHidden
          rowHeader
          className={styles.usage}
          columns={[{ header: C.item }, { header: C.value, numeric: true, mono: true }]}
          rows={plan.usage.map(([label, value]) => ({ key: label, cells: [label, value] }))}
        />
        {plan.keep ? (
          <div className={styles.keep}>
            <ActionControl action={plan.keep} size="md" />
          </div>
        ) : null}
        {plan.keepNote ? <div className={styles.keep}>{plan.keepNote}</div> : null}
        {[plan.undoCancel, plan.settle].map((offer) =>
          offer ? (
            <Fragment key={offer.action.label}>
              <div className={styles.keep}>
                <ActionControl action={offer.action} size="md" />
              </div>
              <div className={styles.hint}>{offer.note}</div>
            </Fragment>
          ) : null,
        )}
        {plan.upgrade ? (
          <>
            {plan.upgrade.choices.map((choice) => (
              <div key={choice.label} className={styles.keep}>
                <ActionControl action={choice} size="md" />
              </div>
            ))}
            <div className={styles.hint}>{plan.upgrade.note}</div>
          </>
        ) : null}
        <div className={styles.hint}>
          {plan.other}{' '}
          <a href={plan.compare.href} className={styles.inlineLink}>
            {plan.compare.label}
          </a>
        </div>
        {plan.toPro ? (
          <div className={styles.hint}>
            {plan.toPro.before}{' '}
            <a href={plan.toPro.href} className={styles.inlineLink}>
              {plan.toPro.address}
            </a>
            . {plan.toPro.after}
          </div>
        ) : null}
        <Table
          label={plan.termsLabel}
          headersHidden
          rowHeader
          className={styles.usage}
          columns={[{ header: C.item }, { header: C.detail }]}
          rows={plan.terms.map((t) => ({
            key: t.label,
            cells: [
              t.label,
              <span key="t" className={styles.term}>
                <span className={shared.muted}>{t.text}</span>
                {t.action ? <ActionControl action={t.action} /> : null}
              </span>,
            ],
          }))}
        />
        {plan.refunds ? (
          <div className={styles.hint}>
            <a href={plan.refunds.href} className={styles.inlineLink}>
              {plan.refunds.label}
            </a>
          </div>
        ) : null}
        {plan.confirm ? (
          <div className={styles.term}>
            <span>{plan.confirm.text}</span>
            <ActionControl action={plan.confirm.action} />
          </div>
        ) : null}
      </div>
    </Card>
  );
}
