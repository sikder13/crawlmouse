import { SiteScreen } from '../../../../../../components/v2/screens/site/SiteScreen';
import { previewOnly } from '../../../_preview/guard';
import { siteRunningPreview, siteRunningShell } from '../../../_preview/accounts';

export default function SiteRunningPreview() {
  previewOnly();
  return <SiteScreen data={siteRunningPreview()} shell={siteRunningShell()} />;
}
