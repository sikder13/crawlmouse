import { UnsubscribeScreen } from '../../../../../components/v2/screens/unsubscribe/UnsubscribeScreen';
import { previewOnly } from '../../_preview/guard';
import { unsubscribePreview } from '../../_preview/screens';

export default function UnsubscribePreview() {
  previewOnly();
  return <UnsubscribeScreen view={unsubscribePreview()} />;
}
