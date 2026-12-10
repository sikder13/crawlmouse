import { previewOnly } from '../../../_preview/guard';
import { StoppedPreview } from '../../../_preview/stopped';

/** A check that stopped with no result: failed, as /audit/[id] draws it. */
export default function CrawlFailedPreview() {
  // The guard runs first, before anything is read from the request.
  previewOnly();
  return <StoppedPreview kind="failed" />;
}
