import { TimelineScreen } from '../../../../../../components/v2/screens/timeline/TimelineScreen';
import { previewOnly } from '../../../_preview/guard';
import { timelinePreview } from '../../../_preview/timeline';

export default function TimelineUnchangedPreview() {
  previewOnly();
  return <TimelineScreen data={timelinePreview('unchanged')} />;
}
