import { IncidentConfirm } from '../../../../../../../components/v2/screens/alerts/IncidentConfirm';
import { IncidentScreen } from '../../../../../../../components/v2/screens/alerts/IncidentScreen';
import { previewOnly } from '../../../../_preview/guard';
import { STORED_INCIDENT_ID, storedIncidentPreview } from '../../../../_preview/screens';

export default function StoredIncidentConfirmPreview() {
  previewOnly();
  return (
    <IncidentScreen
      data={storedIncidentPreview()}
      confirm={<IncidentConfirm incidentId={STORED_INCIDENT_ID} action="acknowledge" />}
    />
  );
}
