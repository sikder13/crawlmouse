import { IntegrationsScreen } from '../../../../../../../components/v2/screens/integrations/IntegrationsScreen';
import { previewOnly } from '../../../../_preview/guard';
import { integrationToolsPreview } from '../../../../_preview/screens';

export default function IntegrationsToolsPreview() {
  previewOnly();
  return <IntegrationsScreen {...integrationToolsPreview('none')} />;
}
