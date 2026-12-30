import { AboutScreen } from '../../../../../components/v2/screens/legal/AboutScreen';
import { previewOnly } from '../../_preview/guard';

export default function AboutPreview() {
  previewOnly();
  return <AboutScreen />;
}
