import { ProofListScreen } from '../../../../../../components/v2/screens/reports-proof/ProofListScreen';
import { proofListPreview } from '../../../_preview/boards';
import { previewOnly } from '../../../_preview/guard';

export default function ProofListPreview() {
  previewOnly();
  return <ProofListScreen data={proofListPreview()} />;
}
