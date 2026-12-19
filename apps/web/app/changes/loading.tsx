import '@/styles/v2/tokens.css';
import { RouteSkeleton } from '@/components/v2/screens/support/RouteSkeleton';

/** The changes log while it loads (U-1). */
export default function ChangesLoading() {
  return <RouteSkeleton shape="list" label="changes" />;
}
