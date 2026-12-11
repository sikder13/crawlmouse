import { AlertsScreen } from '../../../../../../components/v2/screens/alerts/AlertsScreen';
import { previewOnly } from '../../../_preview/guard';
import { alertsSlackFailedPreview } from '../../../_preview/screens';

export default function AlertsSlackFailedPreview() {
  previewOnly();
  return <AlertsScreen data={alertsSlackFailedPreview()} />;
}
