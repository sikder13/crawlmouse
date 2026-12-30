import { IncidentScreen } from '../../../../../../components/v2/screens/alerts/IncidentScreen';
import { previewOnly } from '../../../_preview/guard';
import { incidentPreview } from '../../../_preview/screens';

export default function IncidentPreview() {
  previewOnly();
  return <IncidentScreen data={incidentPreview()} />;
}
