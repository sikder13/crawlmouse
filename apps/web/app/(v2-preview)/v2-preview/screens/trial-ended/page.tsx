import { TrialEndedScreen } from '../../../../../components/v2/screens/trial-end/TrialEndScreen';
import { previewOnly } from '../../_preview/guard';
import { trialEndedPreview } from '../../_preview/screens';

export default function TrialEndedPreview() {
  previewOnly();
  return <TrialEndedScreen data={trialEndedPreview()} />;
}
