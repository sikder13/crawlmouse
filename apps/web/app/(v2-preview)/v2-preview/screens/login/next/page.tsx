import { LoginScreen } from '../../../../../../components/v2/screens/login/LoginScreen';
import { previewOnly } from '../../../_preview/guard';

export default function LoginNextPreview() {
  previewOnly();
  return <LoginScreen doorOpen next="/sites/example-outfitter.com" />;
}
