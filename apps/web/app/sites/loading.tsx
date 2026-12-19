import '@/styles/v2/tokens.css';
import { RouteSkeleton } from '@/components/v2/screens/support/RouteSkeleton';

/** A page under Sites while it loads (U-1). */
export default function SitesLoading() {
  return <RouteSkeleton shape="detail" label="the site" />;
}
