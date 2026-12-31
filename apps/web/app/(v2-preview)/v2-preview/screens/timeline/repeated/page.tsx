import { previewOnly } from '../../../_preview/guard';
import { TimelinePreviewScreen } from '../../../_preview/timeline-screen';

export default function TimelineRepeatedPreview() {
  previewOnly();
  return <TimelinePreviewScreen state="repeated" />;
}
