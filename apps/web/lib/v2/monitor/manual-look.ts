/**
 * "Check now" (issue #641): the one server function that starts a manual look. It stores a
 * `manual_look` row and asks for the site's watched pages to be read (`crawlmouse.look.pages`). It
 * starts no check, and counts against none of the audits' ceilings.
 *
 * The cap is here and nowhere else: MANUAL_LOOKS_PER_DAY looks of a site in any 24 hours. The row is
 * stored first and the site's looks counted after, itself included, so two presses at once cannot both
 * take the last place; a look over the cap is taken back. Two that race for the last place may both be
 * refused.
 *
 * It decides no access: a caller passes a site its viewer may act on.
 */
import type { LookStore } from './look-store';
import { lookable, type LookGate } from './robots-functions';
import type { SentinelStore } from './sentinel-work';
import { postable, type WatchedPagesStore } from './watched-pages-look';

export const MANUAL_LOOKS_PER_DAY = 6;
const DAY_MS = 86_400_000;

export interface PagesRequested {
  id: string;
  name: 'look.pages.requested';
  data: { siteId: string; lookId: string };
}
export const pagesRequested = (siteId: string, lookId: string): PagesRequested => ({
  id: `look-pages:${lookId}`,
  name: 'look.pages.requested',
  data: { siteId, lookId },
});

export interface ManualLookDeps extends LookGate {
  sites: Pick<SentinelStore, 'watchableSite'>;
  looks: Pick<LookStore, 'openManual' | 'dropManual' | 'countManual'>;
  pages: Pick<WatchedPagesStore, 'enabled'>;
  global(): Promise<boolean>;
  send(event: PagesRequested): Promise<unknown>;
}

export type ManualLook =
  | { started: true; lookId: string }
  | {
      started: false;
      why: 'crawl_paused' | 'not_watched' | 'no_watched_pages' | 'daily_limit' | 'capacity';
    };

export async function startManualLook(deps: ManualLookDeps, siteId: string): Promise<ManualLook> {
  const refuse = (why: Extract<ManualLook, { started: false }>['why']): ManualLook => ({
    started: false,
    why,
  });
  if (deps.paused()) return refuse('crawl_paused');
  const site = await deps.sites.watchableSite(siteId);
  if (site === null || !(await lookable(deps, site))) return refuse('not_watched');
  // With no page to read the look would find nothing and still use up one of the day's six.
  if (postable(await deps.pages.enabled(siteId), site.host).length === 0) {
    return refuse('no_watched_pages');
  }
  const now = deps.now();
  const since = new Date(now - DAY_MS).toISOString();
  if ((await deps.looks.countManual(siteId, since)) >= MANUAL_LOOKS_PER_DAY) {
    return refuse('daily_limit');
  }
  if (!(await deps.global())) return refuse('capacity');

  const lookId = await deps.looks.openManual(siteId, new Date(now).toISOString());
  try {
    if ((await deps.looks.countManual(siteId, since)) > MANUAL_LOOKS_PER_DAY) {
      await deps.looks.dropManual(lookId);
      return refuse('daily_limit');
    }
    await deps.send(pagesRequested(siteId, lookId));
  } catch (e) {
    // Not started, so it does not count against the cap.
    await deps.looks.dropManual(lookId);
    throw e;
  }
  return { started: true, lookId };
}
