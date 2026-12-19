import { notFound } from 'next/navigation';
import { TermsScreen } from '@/components/v2/screens/legal/TermsScreen';
import { checksPublicEnabled } from '@/lib/auth/flags';

export { metadata } from '@/app/terms/page';

/**
 * `/terms` on v2, drawn natively (issue #425), while V2_CHECKS_PUBLIC is on (CC-36 D3,
 * `V2_REWRITES`); a 404 with it off.
 */
export default function KeptTermsPage() {
  if (!checksPublicEnabled()) return notFound();
  return <TermsScreen />;
}
