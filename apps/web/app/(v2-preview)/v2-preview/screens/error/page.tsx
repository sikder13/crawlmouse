import { switcherPreview } from '../../_preview/accounts';
import { ErrorPreview } from '../../_preview/ErrorPreview';
import { previewOnly } from '../../_preview/guard';

export default function ErrorScreenPreview() {
  previewOnly();
  return <ErrorPreview shell={switcherPreview('two')} />;
}
