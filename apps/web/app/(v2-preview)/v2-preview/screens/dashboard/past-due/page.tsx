import { DashboardScreen } from '../../../../../../components/v2/screens/dashboard/DashboardScreen';
import { previewOnly } from '../../../_preview/guard';
import { dashboardPastDuePreview } from '../../../_preview/accounts';

export default function DashboardPastDuePreview() {
  previewOnly();
  return <DashboardScreen data={dashboardPastDuePreview()} />;
}
