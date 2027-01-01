import { TodayBoard } from '../../../../../../../components/v2/screens/agency/TodayBoard';
import { previewOnly } from '../../../../_preview/guard';
import { todayPastDuePreview } from '../../../../_preview/boards';

export default function AgencyTodayPastDuePreview() {
  previewOnly();
  return <TodayBoard data={todayPastDuePreview()} />;
}
