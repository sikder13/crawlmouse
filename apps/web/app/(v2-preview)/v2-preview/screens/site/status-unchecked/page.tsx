import { SiteScreen } from '../../../../../../components/v2/screens/site/SiteScreen';
import { shellPreview, sitePreview } from '../../../_preview/accounts';
import { previewOnly } from '../../../_preview/guard';
import { siteStatusPreview } from '../../../_preview/monitoring-status';

export default function SiteStatusUncheckedPreview() {
  previewOnly();
  return (
    <SiteScreen
      data={sitePreview('home')}
      shell={shellPreview('home')}
      monitoring={siteStatusPreview('unchecked')}
    />
  );
}
