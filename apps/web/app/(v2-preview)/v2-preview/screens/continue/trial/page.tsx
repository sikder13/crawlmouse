import { ContinueScreen } from '../../../../../../components/v2/screens/continue/ContinueScreen';
import { previewOnly } from '../../../_preview/guard';

/** Signed in, a new account with the no-card Pro trial started (the design's co_trial). */
export default function ContinueTrialPreview() {
  previewOnly();
  return (
    <ContinueScreen
      state="idle"
      landed={{
        email: 'you@example-outfitter.com',
        next: '/dashboard',
        said: {
          trial: { started: true, endsAt: '2026-11-08T02:41:00.000Z', zone: 'America/New_York' },
          site: { host: 'example-outfitter.com', added: true, checkStarted: true },
        },
      }}
    />
  );
}
