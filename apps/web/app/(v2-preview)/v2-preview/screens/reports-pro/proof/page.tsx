import { ReportsProScreen } from '../../../../../../components/v2/screens/reports-pro/ReportsProScreen';
import { previewOnly } from '../../../_preview/guard';
import { proReportsPreview } from '../../../_preview/reports-pro';

export default function ProReportsPreview() {
  previewOnly();
  return (
    <ReportsProScreen data={proReportsPreview('proof', '/v2-preview/screens/reports-pro/proof')} />
  );
}
