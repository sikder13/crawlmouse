import { DeletionScreen } from '../../../../../../components/v2/screens/deletion/DeletionScreen';
import { previewOnly } from '../../../_preview/guard';
import { deletionPreview } from '../../../_preview/screens';

export default function RestorePreview() {
  previewOnly();
  return <DeletionScreen flow="restore" view={deletionPreview('restore')} />;
}
