import { ProDashboardScreen } from '../../../../../../components/v2/screens/dashboard-pro/ProDashboardScreen';
import { previewOnly } from '../../../_preview/guard';
import { proDashboardPreview } from '../../../_preview/dashboard-pro';

export default function ProDashboardPreview() {
  previewOnly();
  return <ProDashboardScreen data={proDashboardPreview('waiting')} />;
}
