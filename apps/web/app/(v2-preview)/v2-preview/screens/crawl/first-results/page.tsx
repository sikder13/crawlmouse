import { AI_CRAWLERS } from '../../../../../../lib/v2/first-results';
import { recording } from '../../../../../../lib/v2/recordings';
import { FirstResultsPreview } from '../../../_preview/FirstResultsPreview';
import { previewOnly } from '../../../_preview/guard';

const AT_MS = 47_000;

/**
 * The running audit of a large site with V2_RUNNING_FIRST_RESULTS on (S-643): the first results and the
 * email request, 47 seconds into the bad site's recording. The screen is the live one, stopped there.
 */
export default function FirstResultsScreenPreview() {
  previewOnly();
  const rec = recording('bad-site');
  return (
    <FirstResultsPreview
      host={rec.host}
      events={rec.events.filter((e) => e.at_ms <= AT_MS)}
      results={{
        type: 'first_results',
        crawlers: AI_CRAWLERS.map((ua) => ({
          ua,
          blocked: ua === 'OAI-SearchBot' || ua === 'ChatGPT-User',
        })),
        robots_found: true,
        homepage_words: 1340,
        read_by_ms: 9000,
      }}
      // 128 pages read by then: the 1,472 left at that rate are the board's "about 9 more minutes".
      pagesTotal={1600}
    />
  );
}
