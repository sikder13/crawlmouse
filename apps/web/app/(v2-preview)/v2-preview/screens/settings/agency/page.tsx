import { SettingsScreen } from '../../../../../../components/v2/screens/settings/SettingsScreen';
import { previewOnly } from '../../../_preview/guard';
import { settingsAgencyPreview } from '../../../_preview/screens';

export default function SettingsAgencyPreview() {
  previewOnly();
  return <SettingsScreen data={settingsAgencyPreview()} />;
}
