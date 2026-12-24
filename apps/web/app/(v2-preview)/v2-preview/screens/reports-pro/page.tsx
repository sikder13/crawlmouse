import { ReportsProScreen } from '../../../../../components/v2/screens/reports-pro/ReportsProScreen';
import { previewOnly } from '../../_preview/guard';
import { proReportsPreview, proReportsSharePreview } from '../../_preview/reports-pro';

const BASE = '/v2-preview/screens/reports-pro';

type Query = Promise<{ share?: string }>;

/** `?share=1` draws a share link just made, with a made-up token (#534). */
async function ProReports({ searchParams }: { searchParams: Query }) {
  const { share } = await searchParams;
  return (
    <ReportsProScreen
      data={share === '1' ? proReportsSharePreview(BASE) : proReportsPreview('made', BASE)}
    />
  );
}

export default function ProReportsPreview(props: { searchParams: Query }) {
  // The guard runs first, before anything is read from the request.
  previewOnly();
  return <ProReports searchParams={props.searchParams} />;
}
