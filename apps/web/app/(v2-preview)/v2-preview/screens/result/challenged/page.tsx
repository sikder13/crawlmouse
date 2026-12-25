import { AuditPageProvider } from '../../../../../../components/v2/screens/result/AuditPage';
import { fixture } from '../../../../../../lib/v2/fixtures';
import { CHECKS } from '../../../../../../lib/v2/recordings';
import { previewOnly } from '../../../_preview/guard';
import { ResultPreview } from '../../../_preview/ResultPreview';

type Query = Promise<{ live?: string }>;

/**
 * `?live=pro` and `?live=free` draw this kept audit's Share and Download PDF, as its live page does
 * for a reader on that plan, so a test can press them.
 */
async function ResultChallenged({ searchParams }: { searchParams: Query }) {
  const { live } = await searchParams;
  const screen = <ResultPreview name="challenged" />;
  if (live !== 'pro' && live !== 'free') return screen;
  const checkId = CHECKS.challengedFirstAudit;
  const siteId = fixture('challenged-site').checks.find((c) => c.id === checkId)!.site_id;
  return (
    <AuditPageProvider
      page={{
        checkId,
        checkRef: 'preview',
        from: 'result',
        links: {},
        report: { siteId, plan: live },
      }}
    >
      {screen}
    </AuditPageProvider>
  );
}

export default function ResultChallengedPreview(props: { searchParams: Query }) {
  // The guard runs first, before anything is read from the request.
  previewOnly();
  return <ResultChallenged searchParams={props.searchParams} />;
}
