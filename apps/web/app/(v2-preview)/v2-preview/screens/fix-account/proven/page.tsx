import { FixAccountScreen } from '../../../../../../components/v2/screens/fix-account/FixAccountScreen';
import { previewOnly } from '../../../_preview/guard';
import { FIX_ACCOUNT_PREVIEWS } from '../../../_preview/fix-account';

export default function FixAccountProvenPreview() {
  previewOnly();
  return <FixAccountScreen data={FIX_ACCOUNT_PREVIEWS['proven']()} />;
}
