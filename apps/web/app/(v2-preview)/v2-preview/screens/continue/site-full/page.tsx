import { ContinueScreen } from '../../../../../../components/v2/screens/continue/ContinueScreen';
import { previewOnly } from '../../../_preview/guard';

/** Signed in, the named site not added: the plan had no room (the design's co_full). */
export default function ContinueSiteFullPreview() {
  previewOnly();
  return (
    <ContinueScreen
      state="idle"
      landed={{
        email: 'you@example-outfitter.com',
        next: '/dashboard?notice=upgrade_required',
        said: { site: { host: 'example-outfitter.com', added: false, limit: 1, tier: 'free' } },
      }}
    />
  );
}
