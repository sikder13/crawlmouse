import { ResultScreen } from '../../../../../../components/v2/screens/result/ResultScreen';
import { previewOnly } from '../../../_preview/guard';
import { siteLimitedPreview } from '../../../_preview/screens';

/** Note 177: a first audit its site's Crawl-delay limited, with the verdict line and the Pro card. */
export default function ResultSiteLimitedPreview() {
  previewOnly();
  const { data, notice } = siteLimitedPreview();
  return <ResultScreen data={data} notice={notice} siteLimited />;
}
