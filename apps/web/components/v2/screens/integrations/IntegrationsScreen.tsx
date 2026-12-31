import { Button } from '../../Button';
import { Card } from '../../Card';
import { Heading } from '../../Heading';
import { StatusPill } from '../../StatusPill';
import { WEBHOOK_COPY } from '../../../../lib/v2/copy/integrations';
import type { Notice } from '../../../../lib/v2/copy/settings-notices';
import type {
  IntegrationCardView,
  IntegrationsView,
  ToolsView,
} from '../../../../lib/v2/view/integrations';
import { capitalise } from '../../../../lib/v2/words';
import type { ClientRoutingView } from '../../../../lib/v2/view/client-routing';
import { AccountFrame } from '../account/AccountFrame';
import { ActionControl } from '../account/ActionControl';
import shared from '../account/AccountScreen.module.css';
import { HeadlineCard } from '../dashboard-pro/ProDashboardScreen';
import { NoticeLine } from '../settings/NoticeLine';
import { ClientRouteForm } from './ClientRouteForm';
import { ClientRoutingTable } from './ClientRoutingTable';
import { DeployHooksTable } from './DeployHooksTable';
import styles from './IntegrationsScreen.module.css';
import { KeptWebhookCard } from './KeptWebhookCard';
import { WebhookSection } from './WebhookSection';

/** The outgoing webhook and the deploy hooks, with what a preview shows as just created. */
export interface IntegrationTools extends ToolsView {
  /** A preview's made-up values. The page has none: a live value is in a route's answer alone. */
  justCreated?: { secret: string; addresses: Readonly<Record<string, string>> };
}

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
 * The cards as they stand beside the webhook: its test has the same label, so Slack's says which it
 * is, and the two states are written alike.
 */
const cardsBeside = (cards: IntegrationCardView[], tools: IntegrationTools | null) =>
  tools?.webhook
    ? cards.map((c) => ({
        ...c,
        status: { ...c.status, label: capitalise(c.status.label) },
        test: c.test && { ...c.test, context: WEBHOOK_COPY.slackContext },
      }))
    : cards;

function Tools({ tools }: { tools: IntegrationTools | null }) {
  if (tools === null) return null;
  const { webhook, kept, hooks, justCreated } = tools;
  return (
    <>
      {webhook ? <WebhookSection data={webhook} secret={justCreated?.secret} /> : null}
      {kept ? <KeptWebhookCard data={kept} /> : null}
      {hooks ? <DeployHooksTable data={hooks} shown={justCreated?.addresses} /> : null}
    </>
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
  tools,
}: {
  data: IntegrationsView;
  notice: Notice | null;
  routing: ClientRoutingView;
  tools: IntegrationTools | null;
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
      {cardsBeside(data.cards, tools).map((card) => (
        <IntegrationCard key={card.key} card={card} subClass={subClass} />
      ))}
      <Tools tools={tools} />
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
  tools = null,
}: {
  data: IntegrationsView;
  notice?: Notice | null;
  /** An agency's per-client routing (issue #647); null on every other account, and while it is off. */
  routing?: ClientRoutingView | null;
  /** The webhook and the deploy hooks (issue #767); null while V2_WEBHOOKS_AND_DEPLOY_HOOKS is off. */
  tools?: IntegrationTools | null;
}) {
  if (routing)
    return <AgencyIntegrations data={data} notice={notice} routing={routing} tools={tools} />;
  return (
    <AccountFrame shell={data.shell}>
      <header className={shared.header}>
        <div>
          <h1 className={`${shared.title} ${styles.title}`}>{data.title}</h1>
          <div className={`${shared.line} ${styles.line}`}>{data.line}</div>
        </div>
      </header>
      <NoticeLine notice={notice} />
      {cardsBeside(data.cards, tools).map((card) => (
        <IntegrationCard key={card.key} card={card} />
      ))}
      <Tools tools={tools} />
    </AccountFrame>
  );
}
