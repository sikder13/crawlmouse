import { CheckEmailScreen } from '../../../../../../components/v2/screens/check-email/CheckEmailScreen';
import { previewOnly } from '../../../_preview/guard';

/** Check-email, sending again: person check failed (D2 v2-small-pages.html). */
export default function CheckEmailPreview() {
  previewOnly();
  return (
    <CheckEmailScreen
      kind="signin"
      site={null}
      checksPublic={false}
      email="you@company.com"
      resend="verification"
    />
  );
}
