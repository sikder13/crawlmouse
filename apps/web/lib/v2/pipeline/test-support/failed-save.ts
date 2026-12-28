/**
 * A check whose save failed, for the replay tests (issue #492): seeded running, its built file stored
 * as the build step stores it, then failed `persist_failed`; and a replay of it, run as Inngest runs
 * `crawlmouse.check.replay` on each step's first invocation.
 */
import type { CheckOwner } from '../../../../../../inngest/check-events';
import {
  runReplay,
  type ReplayResult,
  type ReplayStepTools,
} from '../../../../../../inngest/check-replay';
import { serialiseBuilt } from '@crawlmouse/engine/v2/pipeline';
import { putJson } from '../evidence';
import { PIECE_CUT } from '../persist';
import { replaySteps } from '../steps';
import type { StepDeps } from '../steps/deps';
import { pathOf } from '../steps/stored';
import type { EvidenceStore, PersistInput } from '../types';
import type { SqlDb } from './sql-store';

/** Stores `input` as the check's `built.json.gz`, as the build step does (steps/finish.ts). */
export const storeBuilt = (evidence: EvidenceStore, check: CheckOwner, input: PersistInput) =>
  putJson(evidence, pathOf(check, 'built'), {
    built: JSON.parse(serialiseBuilt(input.built)) as unknown,
    vantage: [...input.vantage],
    read: input.read,
    cut: PIECE_CUT,
  });

/** Fails the running check `checkId` as its run does when its save fails. */
export async function failSave(db: SqlDb, checkId: string): Promise<void> {
  await db.query(`select public.fail_check($1, 'persist_failed')`, [checkId]);
}

/** A lineage row for `endCheck`, whose values no other row has. */
const LINEAGE = `insert into public.measurement_lineages (id, engine_sha, detector_ruleset_version,
    crawler_registry_version, worker_release, population_version)
  values (gen_random_uuid(), repeat('a', 40), '0.0.1', repeat('b', 64), 'other', null)
  on conflict do nothing`;

/** Makes the check `checkId` one that ended with a result, as empty as the table's rules allow. */
export async function endCheck(
  db: SqlDb,
  checkId: string,
  status: 'finished' | 'partial',
): Promise<void> {
  await db.query(LINEAGE, []);
  await db.query(
    `update public.checks
        set status = $2, failure_reason = null, progress = null,
            finished_at = coalesce(finished_at, queued_at), coverage = '{}'::jsonb,
            technical_seo = 'null'::jsonb, ai_readability = 'null'::jsonb,
            lineage_id = (select id from public.measurement_lineages where worker_release = 'other')
      where id = $1`,
    [checkId, status],
  );
}

/** Another check of `siteId`, queued `minutes` after the check `checkId` (before it, when negative). */
export async function otherCheck(
  db: SqlDb,
  siteId: string,
  checkId: string,
  status: 'running' | 'finished' | 'partial',
  minutes: number,
): Promise<void> {
  const { rows } = await db.query<{ id: string }>(
    `insert into public.checks (site_id, status, trigger, grade_version, queued_at, started_at,
                                progress)
     select $1, 'running', 'manual', '2.0.0', t.at, t.at, '{"steps":[]}'::jsonb
       from (select queued_at + $3 * interval '1 minute' as at
               from public.checks where id = $2) t
     returning id`,
    [siteId, checkId, minutes],
  );
  if (status !== 'running') await endCheck(db, rows[0]!.id, status);
}

/**
 * The deps a replay is given: its store, evidence, database and clock, and settings that are all unset
 * (the save reads V2_REPAIR_HISTORY, issue #627). Reading any other (the worker, discovery, the
 * render, the ledger, the repair history) throws, so a step that crawled, rendered or built would fail.
 */
export const replayDeps = (
  given: Pick<StepDeps, 'store' | 'evidence' | 'persistDb' | 'now'>,
): StepDeps =>
  new Proxy({ env: {}, ...given } as StepDeps, {
    get(target, key) {
      if (!(key in target)) throw new Error(`a replay does not use deps.${String(key)}`);
      return target[key as keyof StepDeps];
    },
  });

/** Runs a replay of `checkId`; `ids` are its steps in order and `sent` the events it sent. */
export async function replay(deps: StepDeps, checkId: string) {
  const ids: string[] = [];
  const sent: unknown[] = [];
  const step: ReplayStepTools = {
    run: (id, fn) => {
      ids.push(id);
      return fn();
    },
    sleep: async (id) => {
      ids.push(id);
    },
    sendEvent: async (id, payload) => {
      ids.push(id);
      sent.push(payload);
    },
  };
  let result: ReplayResult | null = null;
  let error: unknown = null;
  try {
    result = await runReplay({ event: { data: { checkId } }, step }, replaySteps(deps));
  } catch (e) {
    error = e;
  }
  return { result, error, ids, sent };
}
