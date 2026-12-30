import { ProofListScreen } from '../../../../../../../components/v2/screens/reports-proof/ProofListScreen';
import { proofListEmptyPreview } from '../../../../_preview/boards';
import { previewOnly } from '../../../../_preview/guard';

export default function ProofListNonePreview() {
  previewOnly();
  return <ProofListScreen data={proofListEmptyPreview()} />;
}
