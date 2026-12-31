import { DashboardFirstScreen } from '../../../../../../components/v2/screens/dashboard/DashboardScreen';
import { SectionsSkeleton } from '../../../../../../components/v2/screens/support/RouteSkeleton';
import { previewOnly } from '../../../_preview/guard';
import { dashboardPreview } from '../../../_preview/accounts';

/** The Agency dashboard's first screen, sent before the sections under it have been read (#773). */
export default function DashboardRestLoadingPreview() {
  previewOnly();
  return (
    <DashboardFirstScreen data={dashboardPreview('withheld')}>
      <SectionsSkeleton label="the rest of the dashboard" />
    </DashboardFirstScreen>
  );
}
