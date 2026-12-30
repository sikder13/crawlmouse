/**
 * The running page's breadcrumb for this request's reader (CTO note 105): "Free audit" for a reader
 * signed out, without one account to act in, or on Free; on a paid plan, the first link of their own
 * rail (`crawlCrumb`). It reads the viewer as the signed-in screens do (`loadViewer`). It is cosmetic,
 * so it never fails the page: any error reads as "Free audit".
 */
import 'server-only';
import { FREE_AUDIT_CRUMB, crawlCrumb, type CrawlCrumb } from '../view/crawl';
import { loadViewer, type ViewerResult } from './viewer';

/** The crumb for the viewer `load` returns; "Free audit" on any error. */
export async function crumbForViewer(load: () => Promise<ViewerResult>): Promise<CrawlCrumb> {
  try {
    const result = await load();
    return result.kind === 'viewer' ? crawlCrumb(result.viewer.tier) : FREE_AUDIT_CRUMB;
  } catch {
    return FREE_AUDIT_CRUMB;
  }
}

/** The crumb for this request's reader, from its session cookie. */
export const sessionCrawlCrumb = (): Promise<CrawlCrumb> => crumbForViewer(loadViewer);
