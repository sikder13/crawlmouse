import { ProDashboardScreen } from '../../../../../../components/v2/screens/dashboard-pro/ProDashboardScreen';
import { previewOnly } from '../../../_preview/guard';
import { proDashboardPreview } from '../../../_preview/dashboard-pro';
import { dashboardStatusPreview } from '../../../_preview/monitoring-status';

export default function ProDashboardStatusPreview() {
  previewOnly();
  return (
    <ProDashboardScreen
      data={proDashboardPreview('change')}
      monitoring={dashboardStatusPreview()}
    />
  );
}
