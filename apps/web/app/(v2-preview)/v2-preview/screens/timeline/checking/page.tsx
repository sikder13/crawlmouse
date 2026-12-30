import { previewOnly } from '../../../_preview/guard';
import { TimelinePreviewScreen } from '../../../_preview/timeline-screen';

export default function TimelineCheckingPreview() {
  previewOnly();
  return <TimelinePreviewScreen state="checking" />;
}
