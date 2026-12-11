import { Card } from '../../Card';
import { StatusPill } from '../../StatusPill';
import { Switch } from '../../Switch';
import { VisuallyHidden } from '../../VisuallyHidden';
import { ALERTS_TABLES } from '../../../../lib/v2/copy/alerts';
import type { Notice } from '../../../../lib/v2/copy/settings-notices';
import type { ActionView } from '../../../../lib/v2/view/account-actions';
import type { AlertsBandView, AlertsView } from '../../../../lib/v2/view/alerts';
import { ComingMark } from '../agencies/Capability';
import { AccountFrame } from '../account/AccountFrame';
import { ActionControl } from '../account/ActionControl';
import { CardHead } from '../account/parts';
import { HeadlineCard } from '../dashboard-pro/ProDashboardScreen';
import shared from '../account/AccountScreen.module.css';
import { NoticeLine } from '../settings/NoticeLine';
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
                      <RowLink action={r.open} arrow />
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
        <CardHead title={channels.title} sub={channels.sub} />
        <ul className={styles.list} aria-label={T.channels}>
          {channels.rows.map((r) => (
            <li key={r.label} className={styles.li} data-v2-channel={r.label}>
              <div className={styles.main}>
                <span className={styles.label}>{r.label}</span>
                <span className={styles.value}>
                  {r.data ? <b>{r.value}</b> : r.value}
                  {r.scope ? <span className={styles.scope}> · {r.scope}</span> : null}
                </span>
              </div>
              {r.fault ? (
                <StatusPill state="bad">{r.fault}</StatusPill>
              ) : r.action ? (
                <RowLink action={r.action} />
              ) : null}
            </li>
          ))}
        </ul>
        {channels.foot ? <div className={shared.foot}>{channels.foot}</div> : null}
      </Card>

      <Card as="section" className={shared.panel}>
        <CardHead title={rules.title} sub={rules.sub ?? undefined} />
        {rules.rows.length ? (
          <ul className={styles.list} aria-label={T.rules}>
            {rules.rows.map((r) => (
              <li
                key={r.key}
                className={styles.li}
                data-v2-rule={r.key}
                data-v2-verdicts={r.verdicts.join(' ') || undefined}
              >
                <div className={styles.main}>
                  <b className={styles.what}>{r.label}</b>
                  {r.sub ? <span className={styles.sub}>{r.sub}</span> : null}
                </div>
                {r.toggle ? (
                  <span className={styles.switch}>
                    <Switch
                      label={r.label}
                      name="enabled"
                      on={r.on}
                      action={r.toggle.href}
                      fields={r.toggle.fields}
                    />
                    {/* The switch's own state is aria-checked; the word repeats it for the eye. */}
                    <span aria-hidden="true">{r.state}</span>
                  </span>
                ) : r.soon ? (
                  <ComingMark label={r.state} />
                ) : (
                  <span className={styles.sub}>{r.state}</span>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className={styles.empty}>{rules.empty}</p>
        )}
        {rules.foot ? <div className={shared.foot}>{rules.foot}</div> : null}
      </Card>
    </AccountFrame>
  );
}

/**
 * A row's way on, as d1/research/v2-alerts.html draws it: a link in the secondary colour, the Sent
 * rows' with an arrow, and the row it opens said to a screen reader (WCAG 2.4.4). Every row action
 * here is a GET; anything else keeps the shared control.
 */
function RowLink({ action, arrow = false }: { action: ActionView; arrow?: boolean }) {
  if (action.method !== 'get') return <ActionControl action={action} variant="quiet" />;
  return (
    <a className={styles.lnk} href={action.href}>
      {action.label}
      {action.context ? <VisuallyHidden>{` ${action.context}`}</VisuallyHidden> : null}
      {arrow ? (
        <svg className={styles.arrow} viewBox="0 0 16 16" aria-hidden="true">
          <path d="M3 8h10M9 4l4 4-4 4" />
        </svg>
      ) : null}
    </a>
  );
}
