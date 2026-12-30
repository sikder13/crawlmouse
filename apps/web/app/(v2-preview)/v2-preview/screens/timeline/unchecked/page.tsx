import { previewOnly } from '../../../_preview/guard';
import { TimelinePreviewScreen } from '../../../_preview/timeline-screen';

export default function TimelineUncheckedPreview() {
  previewOnly();
  return <TimelinePreviewScreen state="unchecked" />;
}
