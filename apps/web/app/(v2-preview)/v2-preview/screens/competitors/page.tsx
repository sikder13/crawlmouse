import { CompetitorsScreen } from '../../../../../components/v2/screens/competitors/CompetitorsScreen';
import { previewOnly } from '../../_preview/guard';
import { competitorsPreview } from '../../_preview/screens';

export default function CompetitorsPreview() {
  previewOnly();
  return <CompetitorsScreen data={competitorsPreview()} />;
}
