import { switcherPreview } from '../../../_preview/accounts';
import { ErrorPreview } from '../../../_preview/ErrorPreview';
import { previewOnly } from '../../../_preview/guard';

/**
 * The error state of a segment U-1 gave a boundary (Reports, a report, Clients, a client, Client
 * reports, Competitors, Seats): `SegmentError`'s screen, shown here for Client reports.
 */
export default function SegmentErrorPreview() {
  previewOnly();
  return <ErrorPreview path="/agency/reports" shell={switcherPreview('long')} />;
}
