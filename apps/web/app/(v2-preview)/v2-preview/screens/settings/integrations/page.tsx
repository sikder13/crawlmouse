import { IntegrationsScreen } from '../../../../../../components/v2/screens/integrations/IntegrationsScreen';
import { previewOnly } from '../../../_preview/guard';
import { integrationsPreview } from '../../../_preview/screens';

export default function IntegrationsPreview() {
  previewOnly();
  return <IntegrationsScreen data={integrationsPreview()} />;
}
