import { Button } from '../../Button';
import { Card } from '../../Card';
import { Heading } from '../../Heading';
import { StatusPill } from '../../StatusPill';
import type { Notice } from '../../../../lib/v2/copy/settings-notices';
import type { IntegrationCardView, IntegrationsView } from '../../../../lib/v2/view/integrations';
import type { ClientRoutingView } from '../../../../lib/v2/view/client-routing';
import { AccountFrame } from '../account/AccountFrame';
import { ActionControl } from '../account/ActionControl';
import shared from '../account/AccountScreen.module.css';
import { HeadlineCard } from '../dashboard-pro/ProDashboardScreen';
import { NoticeLine } from '../settings/NoticeLine';
import { ClientRouteForm } from './ClientRouteForm';
import { ClientRoutingTable } from './ClientRoutingTable';
import styles from './IntegrationsScreen.module.css';

/**
 * One connection: what it does or holds, its state, and what the reader can do with it. D2's panel
 * (research/v2-small-pages.html, in_*): the head sits on no rule, the controls on one wrapping row.
 */
function IntegrationCard({
  card,
  subClass = styles.sub,
}: {
  card: IntegrationCardView;
  subClass?: string;
}) {
  return (
    <Card as="section" className={styles.panel} data-v2-integration={card.key}>
      <div className={styles.head}>
        <div>
          <Heading level={2} size="s" className={styles.h2}>
            {card.title}
          </Heading>
          {card.body ? <div className={subClass}>{card.body}</div> : null}
        </div>
        <div className={styles.state}>
          <StatusPill state={card.status.state}>{card.status.label}</StatusPill>
        </div>
      </div>
      <div className={styles.body}>
        {card.connect ? <ActionControl action={card.connect} size="md" /> : null}
        {card.disabled ? <Button disabled>{card.disabled}</Button> : null}
        {card.test ? <ActionControl action={card.test} size="md" /> : null}
        {card.disconnect ? (
          <ActionControl action={card.disconnect} variant="quiet" size="md" />
        ) : null}
        {card.upgrade ? <ActionControl action={card.upgrade} size="md" /> : null}
        {card.help ? (
          <a href={card.help.href} target="_blank" rel="noreferrer" className={styles.lnk}>
            {card.help.label}
          </a>
        ) : null}
      </div>
    </Card>
  );
}

/**
 * Settings › Integrations of an agency: one client's form when it is open, where each client's
 * alerts go, then the channel a client
 * without its own uses (the account's Slack card), then what is coming.
 */
function AgencyIntegrations({
  data,
  notice,
  routing,
}: {
  data: IntegrationsView;
  notice: Notice | null;
  routing: ClientRoutingView;
}) {
  const { headline, table, form, coming } = routing;
  const subClass = `${styles.sub} ${styles.measure}`;
  return (
    // The agency rail has no Integrations entry to take the top bar's title from.
    <AccountFrame shell={data.shell} title={data.title}>
      <NoticeLine notice={notice} />
      <HeadlineCard h={headline} />
      {form ? <ClientRouteForm form={form} /> : null}
      <ClientRoutingTable table={table} />
      {data.cards.map((card) => (
        <IntegrationCard key={card.key} card={card} subClass={subClass} />
      ))}
      <Card as="section" className={styles.panel}>
        <div className={styles.head}>
          <div>
            <Heading level={2} size="s" className={styles.h2}>
              {coming.title}
            </Heading>
            <div className={subClass}>{coming.body}</div>
          </div>
          <div className={styles.state}>
            <StatusPill state="neutral">{coming.label}</StatusPill>
          </div>
        </div>
      </Card>
    </AccountFrame>
  );
}

/** Settings › Integrations: the account's connections, and what the last form did. */
export function IntegrationsScreen({
  data,
  notice = null,
  routing = null,
}: {
  data: IntegrationsView;
  notice?: Notice | null;
  /** An agency's per-client routing (issue #647); null on every other account, and while it is off. */
  routing?: ClientRoutingView | null;
}) {
  if (routing) return <AgencyIntegrations data={data} notice={notice} routing={routing} />;
  return (
    <AccountFrame shell={data.shell}>
      <header className={shared.header}>
        <div>
          <h1 className={`${shared.title} ${styles.title}`}>{data.title}</h1>
          <div className={`${shared.line} ${styles.line}`}>{data.line}</div>
        </div>
      </header>
      <NoticeLine notice={notice} />
      {data.cards.map((card) => (
        <IntegrationCard key={card.key} card={card} />
      ))}
    </AccountFrame>
  );
}
