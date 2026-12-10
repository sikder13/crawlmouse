import { previewOnly } from '../../../_preview/guard';
import { StoppedPreview } from '../../../_preview/stopped';

/** A check that stopped with no result: paused, as /audit/[id] draws it. */
export default function CrawlPausedPreview() {
  // The guard runs first, before anything is read from the request.
  previewOnly();
  return <StoppedPreview kind="paused" />;
}
