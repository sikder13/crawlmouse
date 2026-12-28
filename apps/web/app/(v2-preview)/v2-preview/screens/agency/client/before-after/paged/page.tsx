import { BeforeAfterScreen } from '../../../../../../../../components/v2/screens/agency/BeforeAfterScreen';
import { beforeAfterPreview } from '../../../../../_preview/agency';
import { previewOnly } from '../../../../../_preview/guard';
import type { PreviewQuery } from '../../../../../_preview/screens';

async function PagedBeforeAfter({ searchParams }: { searchParams: Promise<PreviewQuery> }) {
  return (
    <BeforeAfterScreen
      data={beforeAfterPreview(
        '/v2-preview/screens/agency/client/before-after/paged',
        await searchParams,
      )}
    />
  );
}

/** A client with 150 open findings, listed a page at a time (issue #541). */
export default function AgencyClientBeforeAfterPagedPreview(props: {
  searchParams: Promise<PreviewQuery>;
}) {
  // The guard runs first, before anything is read from the request.
  previewOnly();
  return <PagedBeforeAfter searchParams={props.searchParams} />;
}
