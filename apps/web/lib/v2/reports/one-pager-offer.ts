/**
 * Who is offered the prospect one-pager (S-540): a reader acting in an account on the Agency plan,
 * while the agency features are live. The audit page asks this for its link; the route that makes the
 * file asks it again, with the seat's own permission (`seat_may export_report`).
 */
import 'server-only';
import { featureComing, featureShown } from '../../feature-switch';
import { loadViewer, type ViewerResult } from '../account/viewer';

/** Whether the one-pager is live: neither hidden nor marked coming with the agency features. */
export const onePagerLive = (): boolean =>
  featureShown('agency_white_label') && !featureComing('agency_white_label');

/** Whether the viewer `load` returns is offered it. The link is an extra, so any error is a no. */
export async function onePagerOfferedTo(load: () => Promise<ViewerResult>): Promise<boolean> {
  if (!onePagerLive()) return false;
  try {
    const result = await load();
    return result.kind === 'viewer' && result.viewer.gates.agencyBranding;
  } catch {
    return false;
  }
}

/** Whether this request's reader is offered it, from their session cookie. */
export const sessionOnePager = (): Promise<boolean> => onePagerOfferedTo(loadViewer);
