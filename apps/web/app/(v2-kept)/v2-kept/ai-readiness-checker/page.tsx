import { notFound } from 'next/navigation';
import { AiReadinessCheckerScreen } from '@/components/v2/screens/ai-readiness/AiReadinessCheckerScreen';
import { checksPublicEnabled } from '@/lib/auth/flags';

export { metadata } from '@/app/ai-readiness-checker/AiReadinessChecker';

/**
 * `/ai-readiness-checker` on v2, drawn natively (issue #425), while V2_CHECKS_PUBLIC is on (CC-36
 * D3, `V2_REWRITES`); a 404 with it off.
 */
export default function KeptAiReadinessCheckerPage() {
  if (!checksPublicEnabled()) return notFound();
  return <AiReadinessCheckerScreen />;
}
