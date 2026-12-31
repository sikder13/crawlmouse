import { AgenciesScreen } from '../../../../../../components/v2/screens/agencies/AgenciesScreen';
import { ALL_SHOWN } from '../../../../../../lib/v2/features';
import { agenciesView } from '../../../../../../lib/v2/view/agencies';
import { previewOnly } from '../../../_preview/guard';
import { SPRINT_ON } from '../../../_preview/sprint';

/** For agencies with every sprint feature on for everyone: the Today board's example leads. */
export default function AgenciesSprintPreview() {
  previewOnly();
  return (
    <AgenciesScreen
      data={agenciesView(
        { billing: true, agencySales: true, accountDoor: true },
        ALL_SHOWN,
        SPRINT_ON,
      )}
    />
  );
}
