import { DashboardScreen } from '../../../../../../components/v2/screens/dashboard/DashboardScreen';
import { dashboardView } from '../../../../../../lib/v2/view/dashboard';
import { previewOnly } from '../../../_preview/guard';
import { freeProvenDataset, freeProvenViewer } from '../../../_preview/accounts';

export default function DashboardFreeProvenPreview() {
  previewOnly();
  return <DashboardScreen data={dashboardView(freeProvenDataset(), freeProvenViewer())} />;
}
