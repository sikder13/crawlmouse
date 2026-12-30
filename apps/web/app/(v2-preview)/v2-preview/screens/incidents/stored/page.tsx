import { IncidentScreen } from '../../../../../../components/v2/screens/alerts/IncidentScreen';
import { previewOnly } from '../../../_preview/guard';
import { storedIncidentPreview } from '../../../_preview/screens';

export default function StoredIncidentPreview() {
  previewOnly();
  return <IncidentScreen data={storedIncidentPreview()} />;
}
