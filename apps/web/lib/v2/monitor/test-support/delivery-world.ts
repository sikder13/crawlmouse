/**
 * What the incident delivery's tests send through (issue #697): the incidents' world, an in-memory mail
 * transport behind the real send ledger, and Slack's real poster over a local fetch. Nothing leaves the
 * process.
 */
import { memoryTransport } from '../../mail/memory';
import type { TransportResult } from '../../mail/transport';
import { supabaseMailLedger } from '../../mail/ledger';
import { incidentAlertTemplate } from '../../mail/templates/incident-alert';
import { incidentRecoveryTemplate } from '../../mail/templates/incident-recovery';
import type { OutgoingMail, RenderedMail } from '../../mail/types';
import { signUp } from '../../../../__tests__/v2/_lib/door-pglite';
import {
  destinationsOf,
  incidentDelivery,
  incidentDeliveryDeps,
  incidentLinks,
  siteReach,
  type IncidentDeliveryDeps,
  type IncidentMail,
  type IncidentTemplates,
} from '../incident-delivery';
import { NO_DELIVERY } from '../incident-functions';
import { engineOn } from '../look-wiring';
import { slackPoster } from '../slack';
import { incidentsWorld, type IncidentsWorld } from './incidents-world';

export const ON = { V2_MONITORING_ENGINE: '1', V2_INCIDENT_ALERTS: '1' };
export const PEPPER = 'p'.repeat(40);
export const SLACK_URL = 'https://hooks.slack.com/services/T0000/B0000/abcdWXYZsecret';
export const OWNER = 'owner@example.test';
export const MANAGER = 'manager@example.test';

/**
 * The templates on this branch link to the site. #680's link to the incident instead, at the same place;
 * this puts those links there, so the mail is the real template's in every other respect.
 */
function linked(mail: RenderedMail, i: IncidentMail, opened: boolean): RenderedMail {
  const { page, acknowledge, intended } = incidentLinks(i.incidentId);
  const more = opened ? [acknowledge, intended] : [];
  const site = `https://crawlmouse.com/sites/${i.siteId}`;
  return {
    ...mail,
    text: mail.text.replaceAll(site, [page, ...more].join('\n')),
    html: mail.html
      .replaceAll(site, page)
      .replace('</body>', `${more.map((url) => `<a href="${url}">Confirm</a>`).join('')}</body>`),
  };
}
export const LINKED: IncidentTemplates = {
  opened: (i) => linked(incidentAlertTemplate(i), i, true),
  recovered: (i) => linked(incidentRecoveryTemplate(i), i, false),
};

export interface DeliveryWorld extends IncidentsWorld {
  clock: number;
  env: Record<string, string | undefined>;
  mails: OutgoingMail[];
  /** What the mail provider answers; sent, by default. */
  mailAnswer: TransportResult;
  posts: { url: string; text: string }[];
  /** What Slack answers: a status, or null for no answer. */
  slackStatus: number | null;
  /** Runs as each message leaves. */
  onSend: () => Promise<void>;
  managerSeat: string;
  deps(over?: Partial<IncidentDeliveryDeps>, sb?: IncidentsWorld['sb']): IncidentDeliveryDeps;
  deliver(
    incidentId: string,
    over?: Partial<IncidentDeliveryDeps>,
  ): ReturnType<ReturnType<typeof incidentDelivery>['deliver']>;
  /** The rows of a message kind, as `status reason channel`, sorted. */
  told(incidentId: string, kind?: 'opened' | 'recovered'): Promise<string[]>;
  /** As the world was made, for the next test: Pro, two seats on email, Slack set for every rule. */
  fresh(): Promise<void>;
}

export async function deliveryWorld(): Promise<DeliveryWorld> {
  const base = await incidentsWorld();
  const managerId = await signUp(base.db, MANAGER);
  const managerSeat = (
    await base.rows(
      `insert into public.seats (account_id, user_id, invited_email, role, status, accepted_at,
                                 client_scope_all)
       values ($1, $2, $3, 'account_manager', 'active', now(), true) returning id`,
      [base.accountId, managerId, MANAGER],
    )
  )[0]!.id as string;
  const w: DeliveryWorld = {
    ...base,
    clock: 0,
    env: { ...ON },
    mails: [],
    mailAnswer: { ok: true, providerId: 'mem_1' },
    posts: [],
    slackStatus: 200,
    onSend: async () => undefined,
    managerSeat,
    deps(over = {}, sb = base.sb) {
      const now = () => w.clock;
      const reach = siteReach(sb, { pepper: PEPPER, mails: true, now });
      return {
        ...incidentDeliveryDeps(w.env, sb, engineOn),
        now,
        pageReady: true,
        reach,
        delivery: {
          resolveDestinations: destinationsOf(reach),
          sendWebhook: NO_DELIVERY.sendWebhook,
        },
        mail: {
          ledger: supabaseMailLedger(sb),
          transport: {
            async send(m) {
              await w.onSend();
              const memory = memoryTransport(w.mailAnswer);
              w.mails.push(m);
              return memory.send(m);
            },
          },
          pepper: PEPPER,
          now: () => new Date(w.clock),
          log: () => undefined,
        },
        linkSecret: 'u'.repeat(40),
        templates: LINKED,
        postSlack: slackPoster({
          validate: async () => undefined,
          fetch: (async (url: string, init: RequestInit) => {
            await w.onSend();
            w.posts.push({ url, text: JSON.parse(init.body as string).text });
            if (w.slackStatus === null) throw new TypeError('fetch failed');
            return new Response('', { status: w.slackStatus });
          }) as typeof fetch,
        }),
        ...over,
      };
    },
    deliver: (incidentId, over) =>
      incidentDelivery(w.deps(over)).deliver(w.accountId, incidentId, 'hourly_robots_read'),
    async told(incidentId, kind = 'opened') {
      const rows = await base.rows(
        `select status, reason, channel from public.incident_deliveries
          where incident_id = $1 and message_kind = $2`,
        [incidentId, kind],
      );
      return rows
        .map((r) => [r.status, r.reason, r.channel].filter((x) => x !== null).join(' '))
        .sort();
    },
    async fresh() {
      await base.reset();
      await base.tier('pro');
      await base.db.exec(`
        delete from public.looks;
        delete from public.watched_pages;
        delete from public.email_sends;
        delete from public.email_suppressions;
        delete from public.alert_rules;
        update public.seats set alert_channels = '{email}';
        update public.accounts
           set deletion_confirmed_at = null, purge_after = null, timezone = 'UTC';
      `);
      await base.rows(`select public.set_account_slack_webhook($1, $2)`, [
        base.accountId,
        SLACK_URL,
      ]);
      await base.rows(`select public.seed_default_alert_rules($1)`, [base.accountId]);
      await base.rows(`update public.alert_rules set channels = '{email,slack}'`);
      Object.assign(w, {
        clock: Date.parse('2026-12-01T10:02:00.000Z'),
        env: { ...ON },
        mails: [],
        mailAnswer: { ok: true, providerId: 'mem_1' },
        posts: [],
        slackStatus: 200,
        onSend: async () => undefined,
      } satisfies Partial<DeliveryWorld>);
    },
  };
  return w;
}
