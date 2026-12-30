import '@/styles/v2/tokens.css';
import { RouteSkeleton } from '@/components/v2/screens/support/RouteSkeleton';

/** Clients, the agency's matrix, while it loads (U-1). */
export default function AgencyLoading() {
  return <RouteSkeleton shape="list" label="clients" />;
}
