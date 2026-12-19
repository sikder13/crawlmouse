import { LoadingPreview } from '../../../_preview/LoadingPreview';
import { previewOnly } from '../../../_preview/guard';

/** Reports, Clients, Client reports, Alerts, Changes, Competitors, Seats and the dashboard, loading. */
export default function LoadingListPreview() {
  previewOnly();
  return <LoadingPreview shape="list" label="reports" />;
}
