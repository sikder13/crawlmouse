import { ClientReportsScreen } from '../../../../../../../components/v2/screens/agency/ReportsScreen';
import { clientReportsPreview } from '../../../../_preview/agency-reports';
import { previewOnly } from '../../../../_preview/guard';

/** One client’s forms, open, with what its report shows (S-531). */
export default function AgencyReportsOptionsPreview() {
  previewOnly();
  return (
    <ClientReportsScreen
      data={clientReportsPreview('/v2-preview/screens/agency/reports/options')}
    />
  );
}
