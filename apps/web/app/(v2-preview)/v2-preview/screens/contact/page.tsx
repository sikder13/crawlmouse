import { ContactScreen } from '../../../../../components/v2/screens/legal/ContactScreen';
import { previewOnly } from '../../_preview/guard';

export default function ContactPreview() {
  previewOnly();
  return <ContactScreen />;
}
