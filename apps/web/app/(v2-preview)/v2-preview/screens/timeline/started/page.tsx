import { previewOnly } from '../../../_preview/guard';
import { TimelinePreviewScreen } from '../../../_preview/timeline-screen';

export default function TimelineStartedPreview() {
  previewOnly();
  return <TimelinePreviewScreen state="started" />;
}
