/**
 * Issue #703: the incident engine, its delivery and its digest as the steps of inngest/incidents.ts, and
 * the guard that keeps the old alerts from telling what an incident tells. functions.ts gives the
 * clients; docs/ops/incident-wiring.md says how the parts meet.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { InngestFunction } from 'inngest';
import {
  createDigestSendFn,
  createDigestTickFn,
  createIncidentConfirmFn,
  createIncidentDeliverFn,
  createIncidentEvaluateFn,
  type EndedLook,
  type IncidentSteps,
} from '../../../../../inngest/incidents';
import type { AlertDeps } from './alerts';
import { digestWork, type DigestDeps } from './digest-functions';
import { incidentDelivery, type IncidentDeliveryDeps } from './incident-delivery';
import {
  incidentWork,
  type ConfirmData,
  type IncidentDeps,
  type Trigger,
} from './incident-functions';
import { utcDay, type LookKind, type LookResult } from './look-store';

/** What the steps run on, over the client `sb` builds when a step runs. */
export interface IncidentWiring {
  sb(): SupabaseClient;
  engine(sb: SupabaseClient): IncidentDeps;
  delivery(sb: SupabaseClient): IncidentDeliveryDeps;
  digest(sb: SupabaseClient): DigestDeps;
}

/** The row of a site's daily look or robots.txt day: there is one of each a day. */
async function lookOfDay(
  sb: SupabaseClient,
  siteId: string,
  kind: LookKind,
  day: string,
): Promise<string | null> {
  const { data, error } = await sb
    .from('looks')
    .select('id')
    .eq('site_id', siteId)
    .eq('kind', kind)
    .eq('day', day)
    .maybeSingle();
  if (error) throw new Error(`incident wiring: reading a look: ${error.code ?? 'error'}`);
  return (data as { id: string } | null)?.id ?? null;
}

async function triggerOf(sb: SupabaseClient, ended: EndedLook): Promise<Trigger | null> {
  const { siteId } = ended;
  if (ended.look === 'pages') return { siteId, lookId: ended.lookId };
  if (ended.look === 'daily') {
    const lookId = await lookOfDay(sb, siteId, 'daily_look', ended.day);
    return lookId === null ? null : { siteId, lookId };
  }
  const lookId = await lookOfDay(sb, siteId, 'hourly_robots_day', utcDay(ended.hour));
  const outcome = ended.outcome as LookResult['outcome'];
  return lookId === null ? null : { siteId, lookId, outcome };
}

export function incidentSteps(wiring: IncidentWiring): IncidentSteps<ConfirmData> {
  const engine = () => incidentWork(wiring.engine(wiring.sb()));
  const digest = () => digestWork(wiring.digest(wiring.sb()));
  return {
    async evaluate(ended) {
      const sb = wiring.sb();
      const deps = wiring.engine(sb);
      if (!deps.enabled()) return { skip: 'off' };
      const trigger = 'checkId' in ended ? ended : await triggerOf(sb, ended);
      return trigger === null ? { skip: 'no_look' } : incidentWork(deps).evaluate(trigger);
    },
    confirm: (data) => engine().confirm(data),
    confirmResult: (data, batchId, last) => engine().confirmResult(data, batchId, last),
    deliver: (accountId, incidentId, source) =>
      incidentDelivery(wiring.delivery(wiring.sb())).deliver(accountId, incidentId, source),
    digestsDue: (now) => digest().digestsDue(now),
    sendDigest: (due) => digest().sendDigest(due),
  };
}

export function incidentFunctionsOver(wiring: IncidentWiring): InngestFunction.Like[] {
  const steps = incidentSteps(wiring);
  return [
    createIncidentEvaluateFn(steps),
    createIncidentConfirmFn(steps),
    createIncidentDeliverFn(steps),
    createDigestTickFn(steps),
    createDigestSendFn(steps),
  ];
}

/**
 * `AlertDeps.engineHas`: the changes of a check the old alerts leave to the incidents. None while the
 * incident page is not ready, since the incident's own message is then held and the old alert is the one
 * a person gets; and none unless the engine may look at the site, both switches on for its account.
 */
export const engineHas =
  (engine: () => IncidentDeps, pageReady: boolean): NonNullable<AlertDeps['engineHas']> =>
  async ({ siteId, checkId }) =>
    pageReady ? incidentWork(engine()).recorded(siteId, checkId) : new Set();
