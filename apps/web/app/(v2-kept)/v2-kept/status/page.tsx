import { notFound } from 'next/navigation';
import { StatusScreen } from '@/components/v2/screens/status/StatusScreen';
import { checksPublicEnabled } from '@/lib/auth/flags';
import { healthReport } from '@/lib/v2/ops/health';

export { metadata } from '@/app/status/page';

// Rendered per request, so the state the page reports is the serving deployment's (CC-33); a
// route-segment export is a literal of its own here, not a re-export (OPERATING-RULES §7).
export const dynamic = 'force-dynamic';

/**
 * `/status` on v2, drawn natively (issue #425), while V2_CHECKS_PUBLIC is on (CC-36 D3,
 * `V2_REWRITES`); a 404 with it off.
 */
export default function KeptStatusPage() {
  if (!checksPublicEnabled()) return notFound();
  return <StatusScreen report={healthReport()} />;
}
