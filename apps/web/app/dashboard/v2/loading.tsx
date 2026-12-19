import '@/styles/v2/tokens.css';
import { RouteSkeleton } from '@/components/v2/screens/support/RouteSkeleton';

/** The Dashboard while it loads (U-1). */
export default function DashboardLoading() {
  return <RouteSkeleton shape="list" label="the dashboard" />;
}
