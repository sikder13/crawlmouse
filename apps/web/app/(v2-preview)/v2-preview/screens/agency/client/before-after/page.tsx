import { BeforeAfterScreen } from '../../../../../../../components/v2/screens/agency/BeforeAfterScreen';
import { beforeAfterPreview } from '../../../../_preview/agency';
import { previewOnly } from '../../../../_preview/guard';

/** A client with two checks, compared (issue #541). */
export default function AgencyClientBeforeAfterPreview() {
  previewOnly();
  return (
    <BeforeAfterScreen
      data={beforeAfterPreview('/v2-preview/screens/agency/client/before-after')}
    />
  );
}
