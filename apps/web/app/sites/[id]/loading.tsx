import '@/styles/v2/tokens.css';
import { RouteSkeleton } from '@/components/v2/screens/support/RouteSkeleton';

/** A site's page while it loads (U-1). */
export default function SiteLoading() {
  return <RouteSkeleton shape="detail" label="the site" />;
}
