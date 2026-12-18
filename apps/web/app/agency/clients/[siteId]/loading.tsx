import '@/styles/v2/tokens.css';
import { RouteSkeleton } from '@/components/v2/screens/support/RouteSkeleton';

/** A client's page while it loads (U-1). */
export default function ClientLoading() {
  return <RouteSkeleton shape="detail" label="the client" />;
}
