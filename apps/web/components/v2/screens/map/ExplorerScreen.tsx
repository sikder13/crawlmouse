import type { LinkMapView } from '../../../../lib/v2/view/link-map';
import { ResultShell } from '../result/ResultScreen';
import { SegmentTabs } from '../segment/SegmentTabs';
import { PageHead } from '../result/PageHead';
import { Explorer } from './Explorer';
import segment from '../segment/SegmentScreen.module.css';

/**
 * The link-map explorer (Final-LinkMap): the crumb and tabs, then the explorer, which holds the
 * keep bar after the evidence and the back and next links, so its one orange element can follow
 * the page selected (Explorer.tsx).
 */
export function ExplorerScreen({ data }: { data: LinkMapView }) {
  const { frame } = data;
  return (
    <ResultShell
      share={{ keptUntil: frame.keptUntil }}
      signedIn={frame.keptUntil === null}
      rerun
      mainClassName={segment.main}
    >
      <PageHead
        domain={frame.domain}
        overview={frame.overview}
        section={frame.section}
        title={'Link map'}
        note={frame.keptUntil ? `kept until ${frame.keptUntil}` : null}
      />
      {/* Under the crumb, as on the tab pages: beside it, a phone squeezed the tabs to a sliver. */}
      <SegmentTabs tabs={frame.tabs} />
      <Explorer data={data} />
    </ResultShell>
  );
}
