import '@/styles/v2/tokens.css';
import { RouteSkeleton } from '@/components/v2/screens/support/RouteSkeleton';

/** Alerts while it loads (U-1). */
export default function AlertsLoading() {
  return <RouteSkeleton shape="list" label="alerts" />;
}
