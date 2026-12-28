import { PlanScreen } from '../../../../../../../components/v2/screens/settings/PlanScreen';
import { previewOnly } from '../../../../_preview/guard';
import { PAID_PLAN_PREVIEWS } from '../../../../_preview/screens';

export default function PlanAgencyConfirmPreview() {
  previewOnly();
  return (
    <PlanScreen data={PAID_PLAN_PREVIEWS['/v2-preview/screens/settings/plan/agency-confirm']()} />
  );
}
