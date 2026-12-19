import '@/styles/v2/tokens.css';
import { RouteSkeleton } from '@/components/v2/screens/support/RouteSkeleton';

/** Seats while it loads (U-1). */
export default function SeatsLoading() {
  return <RouteSkeleton shape="list" label="seats" />;
}
