import type { SettingsView } from '../../../../lib/v2/view/settings';
import { AccountFrame } from '../account/AccountFrame';
import { Notice } from '../account/Notice';
import { Facts } from '../account/Facts';
import shared from '../account/AccountScreen.module.css';
import { PlanCard } from './PlanCard';
import styles from './SettingsScreen.module.css';

/**
 * Settings › Plan: the plan card alone, under the account's address and plan. It answers for an
 * account that holds no site, so billing stays reachable after every site is removed (spec 27).
 */
export function PlanScreen({ data }: { data: SettingsView }) {
  return (
    <AccountFrame shell={data.shell} currentIs="page" planOnPage>
      <div className={styles.head}>
        <header className={shared.header}>
          <div>
            <h1 className={shared.title}>{data.plan.headline}</h1>
            <div className={shared.line}>{data.header.line}</div>
          </div>
        </header>
        <Facts title={data.plan.facts.title} rows={data.plan.facts.rows} data-v2-plan-facts="" />
      </div>
      <Notice notice={data.plan.upgradeNotice} />
      <PlanCard plan={data.plan} columns={data.columns} />
    </AccountFrame>
  );
}
