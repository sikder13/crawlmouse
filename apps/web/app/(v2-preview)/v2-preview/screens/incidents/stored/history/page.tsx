import { IncidentScreen } from '../../../../../../../components/v2/screens/alerts/IncidentScreen';
import { previewOnly } from '../../../../_preview/guard';
import { storedIncidentHistoryPreview } from '../../../../_preview/screens';

export default function StoredIncidentHistoryPreview() {
  previewOnly();
  return <IncidentScreen data={storedIncidentHistoryPreview()} />;
}
