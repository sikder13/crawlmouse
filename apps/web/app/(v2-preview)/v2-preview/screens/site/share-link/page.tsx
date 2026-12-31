import { SiteScreen } from '../../../../../../components/v2/screens/site/SiteScreen';
import { ShareControlPreview } from '../../../_preview/ShareControlPreview';
import { shellPreview, sitePreview } from '../../../_preview/accounts';
import { previewOnly } from '../../../_preview/guard';

export default function SiteShareLinkPreview() {
  previewOnly();
  return (
    <ShareControlPreview>
      <SiteScreen data={sitePreview('home')} shell={shellPreview('home')} />
    </ShareControlPreview>
  );
}
