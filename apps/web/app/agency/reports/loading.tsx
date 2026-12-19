import '@/styles/v2/tokens.css';
import { RouteSkeleton } from '@/components/v2/screens/support/RouteSkeleton';

/** Client reports while it loads (U-1). */
export default function ClientReportsLoading() {
  return <RouteSkeleton shape="list" label="client reports" />;
}
