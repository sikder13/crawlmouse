import { DashboardScreen } from '../../../../../../components/v2/screens/dashboard/DashboardScreen';
import { dashboardView } from '../../../../../../lib/v2/view/dashboard';
import { previewOnly } from '../../../_preview/guard';
import { freeBackDataset, freeBackViewer } from '../../../_preview/accounts';

export default function DashboardFreeBackPreview() {
  previewOnly();
  return <DashboardScreen data={dashboardView(freeBackDataset(), freeBackViewer())} />;
}
