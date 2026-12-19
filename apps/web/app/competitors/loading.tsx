import '@/styles/v2/tokens.css';
import { RouteSkeleton } from '@/components/v2/screens/support/RouteSkeleton';

/** Competitors while it finds where competitors are compared (U-1). */
export default function CompetitorsLoading() {
  return <RouteSkeleton shape="list" label="competitors" />;
}
