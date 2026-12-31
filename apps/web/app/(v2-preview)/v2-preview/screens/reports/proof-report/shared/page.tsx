import { ProofReportScreen } from '../../../../../../../components/v2/screens/reports-proof/ProofReportScreen';
import { proofReportFilePreview } from '../../../../_preview/boards';
import { previewOnly } from '../../../../_preview/guard';

export default function ProofReportSharedPreview() {
  previewOnly();
  return <ProofReportScreen data={proofReportFilePreview('shared')} />;
}
