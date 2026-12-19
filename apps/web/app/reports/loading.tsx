import '@/styles/v2/tokens.css';
import { RouteSkeleton } from '@/components/v2/screens/support/RouteSkeleton';

/** Reports and exports while it loads (U-1). */
export default function ReportsLoading() {
  return <RouteSkeleton shape="list" label="reports" />;
}
