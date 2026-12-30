import { previewOnly } from '../../../_preview/guard';
import { ResultPreview } from '../../../_preview/ResultPreview';

export default function ResultNoGainPreview() {
  previewOnly();
  return <ResultPreview name="no-gain" />;
}
