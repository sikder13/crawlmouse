import { LoadingPreview } from '../../../_preview/LoadingPreview';
import { previewOnly } from '../../../_preview/guard';

/** Settings, Plan, Integrations and Delete, loading. */
export default function LoadingSettingsPreview() {
  previewOnly();
  return <LoadingPreview shape="settings" label="settings" />;
}
