import '@/styles/v2/tokens.css';
import { RouteSkeleton } from '@/components/v2/screens/support/RouteSkeleton';

/** The Timeline while it loads (U-1). */
export default function TimelineLoading() {
  return <RouteSkeleton shape="list" label="timeline" />;
}
