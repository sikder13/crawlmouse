import { ProofScreen } from '../../../../../../../components/v2/screens/proof/ProofScreen';
import { previewOnly } from '../../../../_preview/guard';
import { proofPreview } from '../../../../_preview/proof';

export default function ProofClientReportFixesPreviewPage() {
  previewOnly();
  return <ProofScreen data={proofPreview('/v2-preview/screens/proof/client-report/fixes')} />;
}
