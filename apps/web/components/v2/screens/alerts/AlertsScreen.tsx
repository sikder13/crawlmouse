import { Card } from '../../Card';
import { StatusPill } from '../../StatusPill';
import { Switch } from '../../Switch';
import { Table } from '../../Table';
import { ALERTS_TABLES } from '../../../../lib/v2/copy/alerts';
import type { Notice } from '../../../../lib/v2/copy/settings-notices';
import type { AlertsBandView, AlertsView } from '../../../../lib/v2/view/alerts';
import { ComingMark } from '../agencies/Capability';
import { AccountFrame } from '../account/AccountFrame';
import { ActionControl } from '../account/ActionControl';
import { CardHead } from '../account/parts';
import { HeadlineCard } from '../dashboard-pro/ProDashboardScreen';
import shared from '../account/AccountScreen.module.css';
import { NoticeLine } from '../settings/NoticeLine';
import settings from '../settings/SettingsTable.module.css';
import styles from './AlertsScreen.module.css';

const T = ALERTS_TABLES;

/** The band as the dashboard's headline card draws it (the file's `.hl`). */
const bandCard = (b: AlertsBandView) => ({
  situation: 'alert',
  meta: b.eyebrow,
  title: b.title,
  lead: b.lead,
  actions: b.action ? [{ label: b.action.label, href: b.action.href, primary: true }] : [],
  evidence: b.facts,
});

/**
 * Alerts, as d1/research/v2-alerts.html draws it (r5): the head band with the newest alert, then
 * what was sent, newest first, grouped by message (one per site per check, D4); where alerts go; and
 * the account's rules. The one orange action, in the band, opens the fix for the block still open. `notice` is
 * the line for a form the live page was sent back with (`settingsNotice(query, 'alerts')`).
 */
export function AlertsScreen({
  data,
  notice = null,
}: {
  data: AlertsView;
  notice?: Notice | null;
}) {
  const { header, fired, channels, rules } = data;
  return (
    <AccountFrame shell={data.shell}>
      {data.band ? (
        // The band's verdicts vouch a "blocked" in its title (FACTS I2).
        <div data-v2-verdicts={data.band.verdicts.join(' ') || undefined}>
          <HeadlineCard h={bandCard(data.band)} />
        </div>
      ) : (
        <header className={shared.header}>
          <div>
            <h1 className={shared.title}>{header.title}</h1>
            <div className={shared.line} data-v2-verdicts={header.verdicts.join(' ')}>
              {header.line}
            </div>
          </div>
          {header.actions.length ? (
            <div className={shared.actions}>
              {header.actions.map((a) => (
                <ActionControl key={a.label} action={a} size="md" />
              ))}
            </div>
          ) : null}
        </header>
      )}
      <NoticeLine notice={notice} />

      <Card as="section" className={shared.panel}>
        <CardHead title={fired.title} sub={fired.sub} />
        {fired.messages.length ? (
          <div role="region" aria-label={T.fired}>
            {fired.messages.map((m) => (
              <section key={`${m.siteId} ${m.checkId}`} aria-label={m.label}>
                <p className={styles.grp} data-v2-message={m.label}>
                  {m.label}
                </p>
                <ul className={styles.list}>
                  {m.rows.map((r) => (
                    <li
                      key={r.key}
                      className={styles.li}
                      data-v2-verdicts={r.verdicts.join(' ') || undefined}
                    >
                      <div className={styles.main}>
                        <span>
                          <StatusPill state={r.pill.state}>{r.pill.label}</StatusPill>
                        </span>
                        <b className={styles.what}>{r.what}</b>
                      </div>
                      <ActionControl action={r.open} variant="quiet" />
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        ) : (
          <p className={styles.empty}>{fired.empty}</p>
        )}
        {fired.foot ? <div className={shared.foot}>{fired.foot}</div> : null}
      </Card>

      <Card as="section" className={shared.panel}>
        <CardHead title={channels.title} />
        <Table
          label={T.channels}
          headersHidden
          rowHeader
          className={settings.settings}
          columns={[
            { header: T.channel },
            { header: T.address },
            { header: T.state, numeric: true },
          ]}
          rows={channels.rows.map((r) => ({
            key: r.label,
            cells: [
              r.label,
              <span key="v" className={r.data ? shared.mono : shared.muted}>
                {r.value}
              </span>,
              r.state ? (
                <StatusPill key="s" state={r.state.state}>
                  {r.state.label}
                </StatusPill>
              ) : r.action ? (
                <ActionControl key="a" action={r.action} variant="quiet" />
              ) : null,
            ],
          }))}
        />
        <div className={shared.foot}>{channels.foot}</div>
      </Card>

      <Card as="section" className={shared.panel}>
        <CardHead title={rules.title} />
        {rules.rows.length ? (
          <Table
            label={T.rules}
            headersHidden
            rowHeader
            className={settings.settings}
            columns={[{ header: T.rule }, { header: T.on, numeric: true }]}
            rows={rules.rows.map((r) => ({
              key: r.key,
              cells: [
                <span key="l" data-v2-verdicts={r.verdicts.join(' ')}>
                  {r.label}
                </span>,
                r.toggle ? (
                  <Switch
                    key="s"
                    label={r.label}
                    name="enabled"
                    on={r.on}
                    action={r.toggle.href}
                    fields={r.toggle.fields}
                  />
                ) : r.soon ? (
                  <ComingMark key="s" label={r.state} />
                ) : (
                  <span key="s">{r.state}</span>
                ),
              ],
            }))}
          />
        ) : (
          <p className={styles.empty}>{rules.empty}</p>
        )}
        {rules.foot ? <div className={shared.foot}>{rules.foot}</div> : null}
      </Card>
    </AccountFrame>
  );
}
