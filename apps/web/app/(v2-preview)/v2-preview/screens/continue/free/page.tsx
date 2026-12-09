import { ContinueScreen } from '../../../../../../components/v2/screens/continue/ContinueScreen';
import { previewOnly } from '../../../_preview/guard';

/** Signed in, a new account whose trial the ledger refused (the design's co_free). */
export default function ContinueFreePreview() {
  previewOnly();
  return (
    <ContinueScreen
      state="idle"
      landed={{
        email: 'you@example-outfitter.com',
        next: '/dashboard',
        said: {
          trial: { started: false },
          site: { host: 'example-outfitter.com', added: true, checkStarted: true },
        },
      }}
    />
  );
}
