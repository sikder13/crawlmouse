import { ManualLookControl } from '../../../../components/v2/screens/timeline/ManualLookButton';
import { TimelineScreen } from '../../../../components/v2/screens/timeline/TimelineScreen';
import { TIMELINE_COPY } from '../../../../lib/v2/copy/timeline';
import { timelinePreview, type TimelinePreview } from './timeline';

/** The route's sentence for the look past the day's last (app/api/sites/[id]/manual-look/route.ts). */
export const LIMIT_SAID =
  'A site can be checked now 6 times in any 24 hours, and this one has used them. Try again later.';

/** A Timeline preview, with "Check now" as the state has it. It is drawn inert. */
export function TimelinePreviewScreen({ state }: { state: TimelinePreview }) {
  const said =
    state === 'checking'
      ? TIMELINE_COPY.manual.checking
      : state === 'limit'
        ? LIMIT_SAID
        : undefined;
  return (
    <TimelineScreen
      data={timelinePreview(state)}
      checkNow={<ManualLookControl busy={state === 'checking'} said={said} />}
    />
  );
}
