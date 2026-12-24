import { LiveActions } from '../../../../../components/v2/screens/account/LiveActions';
import { ProDashboardScreen } from '../../../../../components/v2/screens/dashboard-pro/ProDashboardScreen';
import { previewOnly } from '../../_preview/guard';
import { proDashboardPreview } from '../../_preview/dashboard-pro';

type Query = Promise<{ live?: string }>;

/** `?live=1` lets its forms submit, as a signed-in page does, so a test can press Run check. */
async function ProDashboard({ searchParams }: { searchParams: Query }) {
  const { live } = await searchParams;
  const screen = <ProDashboardScreen data={proDashboardPreview('change')} />;
  return live === '1' ? <LiveActions>{screen}</LiveActions> : screen;
}

export default function ProDashboardPreview(props: { searchParams: Query }) {
  // The guard runs first, before anything is read from the request.
  previewOnly();
  return <ProDashboard searchParams={props.searchParams} />;
}
