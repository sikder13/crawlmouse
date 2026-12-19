import { LoadingPreview } from '../../../_preview/LoadingPreview';
import { previewOnly } from '../../../_preview/guard';

/** A report's page (`/reports/<id>`), loading: the proof page's column, with no rail. */
export default function LoadingDocumentPreview() {
  previewOnly();
  return <LoadingPreview shape="document" label="the report" />;
}
