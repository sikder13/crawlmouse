/**
 * The deploy look (issues #641 and #763): one look at a kept site after a deploy its hook announced,
 * which `crawlmouse.look.deploy` (inngest/looks.ts) makes. It reads what "Check now" reads (`readNow`):
 * robots.txt, and the site's watched pages. It starts no check.
 *
 * Its row is opened first, with the time the look was due as its start. A step tried again finds that
 * row and goes on with it, and a second event for a deploy already looked at finds the deploy's.
 */
import { SAME_DEPLOY_MS } from '../account/site-deploy-hook';
import { NOT_FINISHED, type LookResult, type LookStore } from './look-store';
import { readNow, type ReadNowDeps } from './manual-look';
import { lookable } from './robots-functions';
import type { SentinelStore } from './sentinel-work';

export interface DeployLook {
  siteId: string;
  /** What the hook names the deploy by, or null when it names none. */
  deployRef: string | null;
  /** The check the deploy started, when there is one. */
  checkId?: string;
  startedAt: string;
  finishedAt: string;
  result: LookResult;
}

/** Stores a deploy look; answers its id, which its events name. */
export const writeDeployLook = (
  store: Pick<LookStore, 'insertDeploy'>,
  look: DeployLook,
): Promise<string> => store.insertDeploy({ ...look, checkId: look.checkId ?? null });

export interface DeployLookDeps extends ReadNowDeps {
  sites: Pick<SentinelStore, 'watchableSite'>;
  looks: Pick<LookStore, 'deployLooks' | 'insertDeploy' | 'robotsLast' | 'settle'>;
  /** The hour's ceiling on looks across all sites; false when reached or not counted. */
  global(): Promise<boolean>;
}

/** Makes the look due at `at`. The site may have been removed, paused or downgraded since the call. */
export async function makeDeployLook(
  deps: DeployLookDeps,
  siteId: string,
  deployRef: string | null,
  at: string,
): Promise<{ skip: string } | { lookId: string }> {
  if (deps.paused()) return { skip: 'crawl_paused' };
  const site = await deps.sites.watchableSite(siteId);
  if (site === null || !(await lookable(deps, site))) return { skip: 'not_watched' };

  const since = new Date(Date.parse(at) - SAME_DEPLOY_MS).toISOString();
  const recent = await deps.looks.deployLooks(siteId, since);
  const own = recent.find((l) => Date.parse(l.startedAt) === Date.parse(at));
  if (!own && deployRef !== null && recent.some((l) => l.deployRef === deployRef)) {
    return { skip: 'already_looked' };
  }
  if (!(await deps.global())) return { skip: 'capacity' };

  const lookId =
    own?.id ??
    (await writeDeployLook(deps.looks, {
      siteId,
      deployRef,
      startedAt: at,
      finishedAt: at,
      result: NOT_FINISHED,
    }));
  // The queue's clock woke this, and ours may be behind it: a look cannot end before it starts.
  const now = () => Math.max(deps.now(), Date.parse(at));
  await readNow({ ...deps, now }, site, { lookId, source: 'deploy_look' });
  return { lookId };
}
