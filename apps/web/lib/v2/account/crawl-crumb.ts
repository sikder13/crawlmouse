/**
 * The running page's breadcrumb for this request's reader (CTO note 105): "Free audit" for a reader
 * signed out, without one account to act in, or on Free; on a paid plan, the first link of their own
 * rail (`crawlCrumb`). It reads the viewer as the signed-in screens do (`loadViewer`). It is cosmetic,
 * so it never fails the page: any error reads as "Free audit".
 *
 * With it comes the time zone of the account the reader acts in, for the page's times (#653): null
 * for a reader with none to act in, and on any error.
 */
import 'server-only';
import { knownZone } from '../../auth/schedule';
import { clientListHref } from '../view/client-list';
import { FREE_AUDIT_CRUMB, crawlCrumb, type CrawlCrumb } from '../view/crawl';
import { loadViewer, type ViewerResult } from './viewer';

export interface CrawlReader {
  crumb: CrawlCrumb;
  zone: string | null;
}

const NO_READER: CrawlReader = { crumb: FREE_AUDIT_CRUMB, zone: null };

/** The crumb and the zone for the viewer `load` returns; "Free audit" and no zone on any error. */
export async function crawlReaderOf(load: () => Promise<ViewerResult>): Promise<CrawlReader> {
  try {
    const result = await load();
    if (result.kind !== 'viewer') return NO_READER;
    const { tier, account, userId } = result.viewer;
    return { crumb: crawlCrumb(tier, clientListHref(userId)), zone: knownZone(account.timezone) };
  } catch {
    return NO_READER;
  }
}

/** The crumb and the zone for this request's reader, from its session cookie. */
export const sessionCrawlReader = (): Promise<CrawlReader> => crawlReaderOf(loadViewer);
