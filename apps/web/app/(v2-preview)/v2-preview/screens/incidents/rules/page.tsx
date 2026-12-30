import { AlertsTabs } from '../../../../../../components/v2/screens/alerts/AlertsTabs';
import { previewOnly } from '../../../_preview/guard';
import { alertsTabPreview } from '../../../_preview/screens';

export default function IncidentsRulesPreview() {
  previewOnly();
  return <AlertsTabs data={alertsTabPreview('rules')} />;
}
