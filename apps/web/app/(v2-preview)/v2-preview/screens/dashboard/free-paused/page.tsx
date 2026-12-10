import { DashboardScreen } from '../../../../../../components/v2/screens/dashboard/DashboardScreen';
import { dashboardView } from '../../../../../../lib/v2/view/dashboard';
import { previewOnly } from '../../../_preview/guard';
import { freePausedDataset, freeBackViewer } from '../../../_preview/accounts';

export default function DashboardFreePausedPreview() {
  previewOnly();
  return <DashboardScreen data={dashboardView(freePausedDataset(), freeBackViewer())} />;
}
