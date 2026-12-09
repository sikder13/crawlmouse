import { CheckEmailScreen } from '../../../../../../components/v2/screens/check-email/CheckEmailScreen';
import { previewOnly } from '../../../_preview/guard';

/** Check-email after a resend, at a fixed time in a fixed zone (the design's 22). */
export default function CheckEmailSentAgainPreview() {
  previewOnly();
  return (
    <CheckEmailScreen
      kind="signin"
      site={null}
      checksPublic={false}
      email="you@company.com"
      resend={{ sentAt: '2026-10-15T02:40:00.000Z', zone: 'America/New_York' }}
    />
  );
}
