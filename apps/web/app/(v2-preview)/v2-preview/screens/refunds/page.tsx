import RefundsPage from '../../../../refunds/page';
import { previewOnly } from '../../_preview/guard';

/** `/refunds` as it is served (S-644). */
export default function RefundsPreview() {
  previewOnly();
  return <RefundsPage />;
}
