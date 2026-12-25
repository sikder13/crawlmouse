import { LiveActions } from '../../../../../components/v2/screens/account/LiveActions';
import { ReportsProScreen } from '../../../../../components/v2/screens/reports-pro/ReportsProScreen';
import { previewOnly } from '../../_preview/guard';
import { proReportsPreview } from '../../_preview/reports-pro';

type Query = Promise<{ live?: string; site?: string }>;

/** `?site=` picks the site; `?live=1` lets its forms submit, as a signed-in page does. */
async function ReportsPro({ searchParams }: { searchParams: Query }) {
  const { live, site } = await searchParams;
  const screen = (
    <ReportsProScreen data={proReportsPreview('made', '/v2-preview/screens/reports-pro', site)} />
  );
  return live === '1' ? <LiveActions>{screen}</LiveActions> : screen;
}

export default function ReportsProPreviewPage(props: { searchParams: Query }) {
  // The guard runs first, before anything is read from the request.
  previewOnly();
  return <ReportsPro searchParams={props.searchParams} />;
}
