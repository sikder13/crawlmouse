import { previewOnly } from '../../_preview/guard';
import { TimelinePreviewScreen } from '../../_preview/timeline-screen';

export default function TimelineIncidentPreview() {
  previewOnly();
  return <TimelinePreviewScreen state="incident" />;
}
