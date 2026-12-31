/**
 * The alert and weekly-summary functions as production wires them (CC-28 D5, D6): the service-role
 * client's stores, the mailer over Resend, Slack through `slackPoster`, the product events through
 * `captureServerEvent`. Each function builds its clients when a step runs, not when the serve route
 * loads. The serve route registers these with V2_PIPELINE and V2_CHECKS_PUBLIC both set
 * (lib/v2/pipeline/functions.ts).
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { InngestFunction } from 'inngest';
import { createAlertFn } from '../../../../../inngest/alerts';
import { createSummarySendFn, createSummaryTickFn } from '../../../../../inngest/summary';
import { captureServerEvent } from '../../analytics-server';
import { shownFeatures } from '../../feature-switch';
import { ruleSoon } from '../features';
import { mailPepper } from '../mail/address-hash';
import { recoveryNoticesOn } from '../mail/flags';
import { supabaseMailLedger } from '../mail/ledger';
import type { MailDeps } from '../mail/send';
import { resendTransport } from '../mail/transport';
import { linkSecret } from '../mail/unsubscribe-token';
import { deliverAlert, planAlert, type AlertDeps } from './alerts';
import { supabaseAlertStore, supabaseEarlierAlerts } from './alerts-store';
import { slackPoster } from './slack';
import { randomBytes } from 'node:crypto';
import { isCrawlPaused } from '../../crawl-pause';
import { workerClientFromEnv } from '../../worker-client/client';
import { confirmWork, type ConfirmDeps } from './confirm-work';
import { supabaseConfirmStore } from './confirm-store';
import { duePage, sendSummary, type SummaryDeps } from './summary';
import { supabaseSummaryStore } from './summary-store';
import { unsubscribeLinks } from '../mail/links';
import {
  createDeployLookFn,
  createPagesLookFn,
  createRobotsReadFn,
  createRobotsTickFn,
  type RobotsLookSteps,
} from '../../../../../inngest/looks';
import { createWebhookRetryFn } from '../../../../../inngest/webhook';
import { incidentSwitches, monitoringEngine, webhooksAndDeployHooks } from '../sprint-flags';
import { makeDeployLook } from './deploy-look';
import { digestDeps } from './digest-functions';
import { incidentDeliveryDeps, INCIDENT_PAGE_READY } from './incident-delivery';
import { incidentDeps } from './incident-functions';
import { engineHas, incidentFunctionsOver } from './incident-wiring';
import { deployLookDeps, engineOn, manualLookDepsOver, pagesDeps, robotsDeps } from './look-wiring';
import { retryWebhook } from './webhook';
import { webhookDeps } from './webhook-wiring';
import type { ManualLookDeps } from './manual-look';
import { robotsWork } from './robots-functions';
import { pagesWork } from './watched-pages-look';

type Env = Readonly<Record<string, string | undefined>>;

const serviceClient = (env: Env): SupabaseClient =>
  createClient(env.NEXT_PUBLIC_SUPABASE_URL ?? '', env.SUPABASE_SERVICE_ROLE_KEY ?? '', {
    auth: { persistSession: false },
  });

const engineDeps = (env: Env, sb: SupabaseClient) =>
  incidentDeps(env, sb, { engineOn, robotsDeps, pagesDeps });

/** One JSON line per event, with the fields given: ids and codes, never an address or a URL. */
const log = (event: string, fields: Readonly<Record<string, unknown>>) =>
  console.warn(JSON.stringify({ event, ...fields }));

function mailDeps(env: Env, sb: SupabaseClient): MailDeps {
  return {
    ledger: supabaseMailLedger(sb),
    transport: resendTransport(env.RESEND_API_KEY),
    pepper: mailPepper(env),
    now: () => new Date(),
    log,
  };
}

export function alertDeps(env: Env): AlertDeps {
  const sb = serviceClient(env);
  return {
    store: supabaseAlertStore(sb),
    mail: mailDeps(env, sb),
    linkSecret: linkSecret(env),
    unsubscribeLinks: (secret, seatId, now) => unsubscribeLinks(secret, seatId, 'alerts', now),
    postSlack: slackPoster(),
    capture: (accountId, properties) =>
      captureServerEvent(null, {
        event: 'alert_sent',
        distinctId: `account:${accountId}`,
        accountId,
        properties,
      }),
    log,
    now: () => new Date(),
    ruleOff: (kind) => ruleSoon(kind, shownFeatures(env)),
    ...(recoveryNoticesOn(env) ? { earlier: supabaseEarlierAlerts(sb) } : {}),
    engineHas: engineHas(() => engineDeps(env, sb), INCIDENT_PAGE_READY),
  };
}

/** Owner rule R4: the second read's store, worker and crawl pause, built when a step runs. */
export function confirmDeps(env: Env): ConfirmDeps {
  return {
    store: supabaseConfirmStore(serviceClient(env)),
    paused: () => isCrawlPaused(env),
    now: Date.now,
    worker: () => workerClientFromEnv(env),
    // 32 characters of [A-Za-z0-9_-], which the worker's nonce rule takes.
    nonce: () => randomBytes(24).toString('base64url'),
  };
}

export function summaryDeps(env: Env): SummaryDeps {
  const sb = serviceClient(env);
  return {
    store: supabaseSummaryStore(sb, log),
    mail: mailDeps(env, sb),
    linkSecret: linkSecret(env),
    unsubscribeLinks: (secret, seatId, now) => unsubscribeLinks(secret, seatId, 'summary', now),
    capture: (accountId, properties) =>
      captureServerEvent(null, {
        event: 'summary_sent',
        distinctId: `account:${accountId}`,
        accountId,
        properties,
      }),
    log,
    now: () => new Date(),
  };
}

/** What `startManualLook` runs on (issue #641), for the route that starts "Check now". */
export const manualLookDeps = (env: Env = process.env): ManualLookDeps =>
  manualLookDepsOver(env, serviceClient(env));

/**
 * Issue #641: the hourly robots.txt tick and read, and the watched pages' look. None while
 * V2_MONITORING_ENGINE is off; in preview they are registered, and look at the lab accounts' sites.
 * Issue #763's deploy look is a fourth while V2_WEBHOOKS_AND_DEPLOY_HOOKS is not off as well.
 */
export function lookFunctions(env: Env = process.env): InngestFunction.Like[] {
  if (monitoringEngine(env) === 'off') return [];
  const robots = () => robotsWork(robotsDeps(env, serviceClient(env)));
  const pages = () => pagesWork(pagesDeps(env, serviceClient(env)));
  const robotsSteps: RobotsLookSteps = {
    robotsDue: (hour) => robots().robotsDue(hour),
    robotsRead: (siteId, hour) => robots().robotsRead(siteId, hour),
  };
  return [
    createRobotsTickFn(robotsSteps),
    createRobotsReadFn(robotsSteps),
    createPagesLookFn({
      pagesPost: (siteId, lookId) => pages().pagesPost(siteId, lookId),
      pagesResult: (siteId, lookId, batchId, last) =>
        pages().pagesResult(siteId, lookId, batchId, last),
      pagesSpellings: (siteId, ids) => pages().pagesSpellings(siteId, ids),
      pagesPostAgain: (siteId, lookId, found) => pages().pagesPostAgain(siteId, lookId, found),
      pagesFinish: (siteId, lookId, waiting, found, batchId, last) =>
        pages().pagesFinish(siteId, lookId, waiting, found, batchId, last),
    }),
    ...(webhooksAndDeployHooks(env) === 'off'
      ? []
      : [
          createDeployLookFn({
            deployLook: (siteId, deployRef, at) =>
              makeDeployLook(deployLookDeps(env, serviceClient(env)), siteId, deployRef, at),
          }),
        ]),
  ];
}

/**
 * Issue #659: an outgoing webhook's retries. None while V2_WEBHOOKS_AND_DEPLOY_HOOKS is off; in preview
 * it is registered, and each attempt asks whether the switch is on for its account.
 */
export function webhookFunctions(env: Env = process.env): InngestFunction.Like[] {
  if (webhooksAndDeployHooks(env) === 'off') return [];
  return [
    createWebhookRetryFn({
      attempt: (accountId, deliveryId) =>
        retryWebhook(webhookDeps(env, serviceClient(env)), { accountId, deliveryId }),
    }),
  ];
}

/**
 * Issue #703: the incident evaluation, its confirm read, the delivery and the weekly digest. None while
 * either of V2_MONITORING_ENGINE and V2_INCIDENT_ALERTS is off; in preview they are registered, and work
 * for the preview accounts.
 */
export function incidentFunctions(env: Env = process.env): InngestFunction.Like[] {
  if (incidentSwitches(env) === 'off') return [];
  return incidentFunctionsOver({
    sb: () => serviceClient(env),
    engine: (sb) => engineDeps(env, sb),
    delivery: (sb) => incidentDeliveryDeps(env, sb, engineOn),
    digest: (sb) => digestDeps(env, sb, { engineOn }, mailDeps(env, sb)),
  });
}

export function monitorFunctions(env: Env = process.env): InngestFunction.Like[] {
  return [
    createAlertFn(
      {
        plan: (checkId) => planAlert(alertDeps(env), checkId),
        post: (checkId, n) => confirmWork(confirmDeps(env)).post(checkId, n),
        read: (checkId, batchId, ids) => confirmWork(confirmDeps(env)).read(checkId, batchId, ids),
        deliver: (checkId, channel, reads) => deliverAlert(alertDeps(env), checkId, channel, reads),
      },
      env,
    ),
    createSummaryTickFn({
      due: (now, after, limit) =>
        duePage(supabaseSummaryStore(serviceClient(env), log), new Date(now), after, limit),
    }),
    createSummarySendFn({ send: (due) => sendSummary(summaryDeps(env), due) }, env),
  ];
}
