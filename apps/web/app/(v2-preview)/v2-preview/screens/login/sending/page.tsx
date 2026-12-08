import { LoginScreen } from '../../../../../../components/v2/screens/login/LoginScreen';
import { previewOnly } from '../../../_preview/guard';

export default function LoginSendingPreview() {
  previewOnly();
  return <LoginScreen doorOpen initial="sending" />;
}
