import { TodayBoard } from '../../../../../../../components/v2/screens/agency/TodayBoard';
import { todayPreview } from '../../../../_preview/boards';
import { previewOnly } from '../../../../_preview/guard';

export default function AgencyTodayNonePreview() {
  previewOnly();
  return <TodayBoard data={todayPreview([])} />;
}
