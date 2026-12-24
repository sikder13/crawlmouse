import { BeforeAfterScreen } from '../../../../../../../../components/v2/screens/agency/BeforeAfterScreen';
import { beforeAfterPreview } from '../../../../../_preview/agency';
import { previewOnly } from '../../../../../_preview/guard';

/** A client with one check: nothing to compare yet (issue #541). */
export default function AgencyClientOneCheckPreview() {
  previewOnly();
  return (
    <BeforeAfterScreen
      data={beforeAfterPreview('/v2-preview/screens/agency/client/before-after/one-check')}
    />
  );
}
