import { ProofReportScreen } from '../../../../../../../components/v2/screens/reports-proof/ProofReportScreen';
import { proofReportFilePreview } from '../../../../_preview/boards';
import { previewOnly } from '../../../../_preview/guard';

export default function ProofReportMadePreview() {
  previewOnly();
  return <ProofReportScreen data={proofReportFilePreview('made')} />;
}
