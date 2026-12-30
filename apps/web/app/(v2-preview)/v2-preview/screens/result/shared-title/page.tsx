import { previewOnly } from '../../../_preview/guard';
import { ResultPreview } from '../../../_preview/ResultPreview';

export default function ResultSharedTitlePreview() {
  previewOnly();
  return <ResultPreview name="shared-title" />;
}
