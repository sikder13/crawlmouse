import '@/styles/v2/tokens.css';
import { RouteSkeleton } from '@/components/v2/screens/support/RouteSkeleton';

/** A report's page while it loads (U-1): the proof page has no rail. */
export default function ReportLoading() {
  return <RouteSkeleton shape="document" label="the report" />;
}
