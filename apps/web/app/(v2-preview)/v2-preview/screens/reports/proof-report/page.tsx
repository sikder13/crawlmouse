import { ProofReportScreen } from '../../../../../../components/v2/screens/reports-proof/ProofReportScreen';
import { proofReportPreview } from '../../../_preview/boards';
import { previewOnly } from '../../../_preview/guard';

export default function ProofReportPreview() {
  previewOnly();
  return <ProofReportScreen data={proofReportPreview()} />;
}
