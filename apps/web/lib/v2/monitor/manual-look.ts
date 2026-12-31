/**
 * "Check now" (issue #641): the one server function that starts a manual look. It stores a
 * `manual_look` row, reads robots.txt, and then asks for the site's watched pages to be read
 * (`crawlmouse.look.pages`), which settles the row. A site with no watched page is settled here, from
 * the robots.txt read alone. It starts no check, and counts against none of the audits' ceilings.
 *
 * robots.txt is compared with the last one the hourly reads read, and a change is recorded as theirs
 * are (`recordRobots`), naming this look. The text is not stored on this row, which has no column for
 * it, nor on the hourly row, so the next hourly read finds the same difference. On the same UTC day,
 * with no sign of a change back in between, that is the same event, which `recordEvent` does not write
 * again (issue #657).
 *
 * The cap is here and nowhere else: MANUAL_LOOKS_PER_DAY looks of a site in any 24 hours. The row is
 * stored first and the site's looks counted after, itself included, so two presses at once cannot both
 * take the last place; a look over the cap is taken back. Two that race for the last place may both be
 * refused.
 *
 * It decides no access: a caller passes a site its viewer may act on.
 */
import type { safeFetch } from '@crawlmouse/engine/v2/pipeline';
import type { LookEvent } from '../record/record-event';
import type { LookResult, LookStore } from './look-store';
import { lookable, recordRobots, type LookGate } from './robots-functions';
import { fetchRobots } from './robots-hourly';
import { declaredRead, type SentinelStore, type WatchableSite } from './sentinel-work';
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

export interface ReadNowDeps extends LookGate {
  looks: Pick<LookStore, 'robotsLast' | 'settle' | 'storeAccess'>;
  pages: Pick<WatchedPagesStore, 'enabled'>;
  record(event: LookEvent): Promise<boolean>;
  fetch: typeof safeFetch;
  send(event: PagesRequested): Promise<unknown>;
}

/**
 * What a manual look and a deploy look read, into the row `look` names: robots.txt, and then the site's
 * watched pages, which settle the row. A site with none is settled here, from robots.txt alone. What
 * robots.txt says to each crawler is stored on the row either way, and the pages add to it.
 */
export async function readNow(
  deps: ReadNowDeps,
  site: WatchableSite,
  look: Pick<LookEvent, 'lookId' | 'source'>,
): Promise<void> {
  const { siteId } = site;
  const { lookId } = look;
  const answer = await fetchRobots(site.host, deps.fetch);
  const at = new Date(deps.now()).toISOString();
  const changes = await recordRobots(deps.record, answer, await deps.looks.robotsLast(siteId), {
    ...look,
    siteId,
    detectedAt: at,
    where: 'robots.txt',
  });
  const access = answer.read ? declaredRead(answer.body, at) : null;
  // Before the pages are asked for: what they say does not take `changed` back.
  if (changes > 0) await deps.looks.settle(lookId, { outcome: 'changed' }, at, access);

  if (postable(await deps.pages.enabled(siteId), site.host).length > 0) {
    if (changes === 0 && access) await deps.looks.storeAccess(lookId, access);
    await deps.send(pagesRequested(siteId, lookId));
  } else if (changes === 0) {
    const result: LookResult = answer.read ? { outcome: 'unchanged' } : answer.result;
    await deps.looks.settle(lookId, result, at, access);
  }
}

export interface ManualLookDeps extends ReadNowDeps {
  sites: Pick<SentinelStore, 'watchableSite'>;
  looks: ReadNowDeps['looks'] & Pick<LookStore, 'openManual' | 'dropManual' | 'countManual'>;
  global(): Promise<boolean>;
}

export type ManualLook =
  | { started: true; lookId: string }
  | { started: false; why: 'crawl_paused' | 'not_watched' | 'daily_limit' | 'capacity' };

export async function startManualLook(deps: ManualLookDeps, siteId: string): Promise<ManualLook> {
  const refuse = (why: Extract<ManualLook, { started: false }>['why']): ManualLook => ({
    started: false,
    why,
  });
  if (deps.paused()) return refuse('crawl_paused');
  const site = await deps.sites.watchableSite(siteId);
  if (site === null || !(await lookable(deps, site))) return refuse('not_watched');
  const now = deps.now();
  const since = new Date(now - DAY_MS).toISOString();
  if ((await deps.looks.countManual(siteId, since)) >= MANUAL_LOOKS_PER_DAY) {
    return refuse('daily_limit');
  }
  if (!(await deps.global())) return refuse('capacity');

  const lookId = await deps.looks.openManual(siteId, new Date(now).toISOString());
  let recording = false;
  try {
    if ((await deps.looks.countManual(siteId, since)) > MANUAL_LOOKS_PER_DAY) {
      await deps.looks.dropManual(lookId);
      return refuse('daily_limit');
    }

    const record = (event: LookEvent) => {
      recording = true;
      return deps.record(event);
    };
    // `changes.source` names no manual look; the row's look_id does.
    await readNow({ ...deps, record }, site, { lookId, source: null });
  } catch (e) {
    // It did not finish, so it does not count against the cap, unless an event may already name it.
    if (!recording) await deps.looks.dropManual(lookId);
    throw e;
  }
  return { started: true, lookId };
}
