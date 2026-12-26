import { previewOnly } from '../../../_preview/guard';
import { StoppedPreview } from '../../../_preview/stopped';

type SearchParams = Promise<{ cancelled?: string }>;

/** A check that stopped with no result: failed, as /audit/[id] draws it. */
export default function CrawlFailedPreview(props: { searchParams: SearchParams }) {
  // The guard runs first, before anything is read from the request.
  previewOnly();
  return <Preview searchParams={props.searchParams} />;
}

/** Stalled, for nobody's reader; with `cancelled`, a kept check its Pro reader cancelled. */
async function Preview({ searchParams }: { searchParams: SearchParams }) {
  return (
    <StoppedPreview
      kind={(await searchParams).cancelled === undefined ? 'failed' : 'cancelled-pro'}
    />
  );
}
