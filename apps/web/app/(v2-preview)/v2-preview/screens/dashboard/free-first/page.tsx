import { DashboardScreen } from '../../../../../../components/v2/screens/dashboard/DashboardScreen';
import { dashboardView } from '../../../../../../lib/v2/view/dashboard';
import { fixture } from '../../../../../../lib/v2/fixtures';
import { previewOnly } from '../../../_preview/guard';
import { freeFirstViewer } from '../../../_preview/accounts';

export default function DashboardFreeFirstPreview() {
  previewOnly();
  return <DashboardScreen data={dashboardView(fixture('bad-site'), freeFirstViewer())} />;
}
