import { LoginScreen } from '../../../../../../components/v2/screens/login/LoginScreen';
import { previewOnly } from '../../../_preview/guard';

export default function LoginSignedOutPreview() {
  previewOnly();
  return <LoginScreen doorOpen signedOut />;
}
