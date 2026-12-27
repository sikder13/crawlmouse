import { ClientReportsScreen } from '../../../../../../../components/v2/screens/agency/ReportsScreen';
import { clientReportsPreview } from '../../../../_preview/agency-reports';
import { previewOnly } from '../../../../_preview/guard';

/** Client reports of an agency with no client yet, and so none sent. */
export default function AgencyReportsEmptyPreview() {
  previewOnly();
  return (
    <ClientReportsScreen data={clientReportsPreview('/v2-preview/screens/agency/reports/empty')} />
  );
}
