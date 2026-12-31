import { IntegrationsScreen } from '../../../../../../../../components/v2/screens/integrations/IntegrationsScreen';
import { previewOnly } from '../../../../../_preview/guard';
import { routingToolsPreview } from '../../../../../_preview/boards';

export default function IntegrationsAgencyToolsPreview() {
  previewOnly();
  return <IntegrationsScreen {...routingToolsPreview()} />;
}
