import { notFound } from 'next/navigation';
import { PrivacyScreen } from '@/components/v2/screens/legal/PrivacyScreen';
import { checksPublicEnabled } from '@/lib/auth/flags';

export { metadata } from '@/app/privacy/page';

/**
 * `/privacy` on v2, drawn natively (issue #425), while V2_CHECKS_PUBLIC is on (CC-36 D3,
 * `V2_REWRITES`); a 404 with it off.
 */
export default function KeptPrivacyPage() {
  if (!checksPublicEnabled()) return notFound();
  return <PrivacyScreen />;
}
