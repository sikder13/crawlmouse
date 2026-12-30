import { WatchedPages } from '../../../../../../../components/v2/screens/site/WatchedPages';
import { previewOnly } from '../../../../_preview/guard';
import { watchedPagesPreview } from '../../../../_preview/watched-pages';

export default function WatchedPagesReadOnlyPreview() {
  previewOnly();
  return <WatchedPages data={watchedPagesPreview('read-only')} />;
}
