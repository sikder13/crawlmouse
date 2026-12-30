import { IntegrationsScreen } from '../../../../../../../../components/v2/screens/integrations/IntegrationsScreen';
import { routingPreview } from '../../../../../_preview/boards';
import { previewOnly } from '../../../../../_preview/guard';

export default function IntegrationsAgencyFormPreview() {
  previewOnly();
  return <IntegrationsScreen {...routingPreview(true)} />;
}
