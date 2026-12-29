/**
 * The deploy look's writer (issue #641), for the deploy hook of piece 5b: it stores a look made after
 * a deploy, so the hook does not write `looks` itself. Nothing calls it yet.
 */
import type { LookResult, LookStore } from './look-store';

export interface DeployLook {
  siteId: string;
  /** What the hook names the deploy by. */
  deployRef: string;
  /** The check the deploy started, when there is one. */
  checkId?: string;
  startedAt: string;
  finishedAt: string;
  result: LookResult;
}

/** Stores a finished deploy look; answers its id, which its events name. */
export const writeDeployLook = (
  store: Pick<LookStore, 'insertDeploy'>,
  look: DeployLook,
): Promise<string> => store.insertDeploy({ ...look, checkId: look.checkId ?? null });
