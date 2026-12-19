import { LoadingPreview } from '../../../_preview/LoadingPreview';
import { previewOnly } from '../../../_preview/guard';

/** A site's page and a client's page, loading. */
export default function LoadingDetailPreview() {
  previewOnly();
  return <LoadingPreview shape="detail" label="the client" />;
}
