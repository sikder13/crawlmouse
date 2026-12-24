import { previewOnly } from '../../../../_preview/guard';
import { LinksExternalPreview } from '../../../../_preview/SegmentPreview';

export default function SegmentLinksExternalPreview() {
  previewOnly();
  return <LinksExternalPreview />;
}
