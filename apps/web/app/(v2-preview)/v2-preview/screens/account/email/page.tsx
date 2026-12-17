import { EmailLinkScreen } from '../../../../../../components/v2/screens/email-change/EmailLinkScreen';
import { previewOnly } from '../../../_preview/guard';
import { emailChangePreview } from '../../../_preview/screens';

export default function EmailChangePreview() {
  previewOnly();
  return <EmailLinkScreen flow="emailChange" view={emailChangePreview()} />;
}
