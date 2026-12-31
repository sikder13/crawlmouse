import { IntegrationsScreen } from '../../../../../../../../components/v2/screens/integrations/IntegrationsScreen';
import { previewOnly } from '../../../../../_preview/guard';
import { integrationsKeptPreview } from '../../../../../_preview/screens';

export default function IntegrationsToolsFreePreview() {
  previewOnly();
  return <IntegrationsScreen {...integrationsKeptPreview()} />;
}
