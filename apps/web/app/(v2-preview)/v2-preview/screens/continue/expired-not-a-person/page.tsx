import { ContinueScreen } from '../../../../../../components/v2/screens/continue/ContinueScreen';
import { previewOnly } from '../../../_preview/guard';

/** Continue, link expired: new link, person check failed (D2 v2-small-pages.html). */
export default function ContinueExpiredPreview() {
  previewOnly();
  return <ContinueScreen state="expired" send="verification" />;
}
