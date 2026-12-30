import { previewOnly } from '../../../_preview/guard';
import { TimelinePreviewScreen } from '../../../_preview/timeline-screen';

export default function TimelineFirstPreview() {
  previewOnly();
  return <TimelinePreviewScreen state="first" />;
}
