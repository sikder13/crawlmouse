import { LiveActions } from '../../../../../components/v2/screens/account/LiveActions';
import { ReportsProScreen } from '../../../../../components/v2/screens/reports-pro/ReportsProScreen';
import { previewOnly } from '../../_preview/guard';
import { proReportsPreview, proReportsSharePreview } from '../../_preview/reports-pro';

type Query = Promise<{ live?: string; site?: string; share?: string }>;

/**
 * `?site=` picks the site; `?live=1` lets its forms submit, as a signed-in page does.
 * `?share=1` draws a share link just made, with a made-up token (#534).
 */
async function ReportsPro({ searchParams }: { searchParams: Query }) {
  const { live, site, share } = await searchParams;
  const data =
    share === '1'
      ? proReportsSharePreview('/v2-preview/screens/reports-pro')
      : proReportsPreview('made', '/v2-preview/screens/reports-pro', site);
  const screen = <ReportsProScreen data={data} />;
  return live === '1' ? <LiveActions>{screen}</LiveActions> : screen;
}

export default function ReportsProPreviewPage(props: { searchParams: Query }) {
  // The guard runs first, before anything is read from the request.
  previewOnly();
  return <ReportsPro searchParams={props.searchParams} />;
}
