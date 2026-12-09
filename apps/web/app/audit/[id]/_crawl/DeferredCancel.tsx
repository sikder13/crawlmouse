'use client';

import { Button } from '../../../../components/v2/Button';
import { CANCEL } from '../../../../components/v2/screens/crawl/CrawlScreen';
import { CANCEL_FAILED } from '../../../../lib/v2/view/crawl';
import { useCancelCheck } from './use-cancel';

/**
 * A deferred check's Cancel control (R1, owner choice d): the running page's, with the same words,
 * route and failure sentence. The paused page (StoppedCrawl) puts it where the running page has it,
 * at the end of the crumb bar.
 */
export function DeferredCancel({ checkId }: { checkId: string }) {
  const { onCancel, cancelling, cancelFailed } = useCancelCheck(checkId);
  return (
    <>
      <Button variant="quiet" size="sm" onClick={onCancel} disabled={cancelling}>
        {CANCEL}
      </Button>
      <span role="status">{cancelFailed ? CANCEL_FAILED : null}</span>
    </>
  );
}
