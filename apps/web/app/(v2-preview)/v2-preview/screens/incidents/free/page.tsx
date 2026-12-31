import { AlertsFreePlan } from '../../../../../../components/v2/screens/alerts/AlertsFreePlan';
import { previewOnly } from '../../../_preview/guard';
import { alertsFreePlanPreview } from '../../../_preview/screens';

export default function IncidentsFreePreview() {
  previewOnly();
  return <AlertsFreePlan {...alertsFreePlanPreview()} />;
}
