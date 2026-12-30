import { previewOnly } from '../../../_preview/guard';
import { TimelinePreviewScreen } from '../../../_preview/timeline-screen';

export default function TimelineFreePreview() {
  previewOnly();
  return <TimelinePreviewScreen state="free" />;
}
