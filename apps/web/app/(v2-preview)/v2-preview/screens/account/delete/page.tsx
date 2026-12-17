import { DeletionScreen } from '../../../../../../components/v2/screens/deletion/DeletionScreen';
import { previewOnly } from '../../../_preview/guard';
import { deletionPreview } from '../../../_preview/screens';

export default function DeleteConfirmPreview() {
  previewOnly();
  return <DeletionScreen flow="deleteConfirm" view={deletionPreview('deleteConfirm')} />;
}
