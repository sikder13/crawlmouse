import { CheckEmailScreen } from '../../../../../../components/v2/screens/check-email/CheckEmailScreen';
import { previewOnly } from '../../../_preview/guard';

/** Check-email while a resend is on its way (the design's 21). */
export default function CheckEmailResendingPreview() {
  previewOnly();
  return (
    <CheckEmailScreen
      kind="signin"
      site={null}
      checksPublic={false}
      email="you@company.com"
      resend="sending"
    />
  );
}
