import { PlanScreen } from '../../../../../../components/v2/screens/settings/PlanScreen';
import { previewOnly } from '../../../_preview/guard';
import { planPreview } from '../../../_preview/screens';

export default function PlanPreview() {
  previewOnly();
  return <PlanScreen data={planPreview()} />;
}
