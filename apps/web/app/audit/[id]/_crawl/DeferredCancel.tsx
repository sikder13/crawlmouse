'use client';

import { CancelControl } from '../../../../components/v2/screens/crawl/CancelControl';
import { CANCEL_FAILED } from '../../../../lib/v2/view/crawl';
import { useCancelCheck } from './use-cancel';

/**
 * A deferred check's Cancel control (R1, owner choice d): the running page's, with the same words,
 * question, route and failure sentence. The paused page (StoppedCrawl) puts it where the running
 * page has it, at the end of the crumb bar.
 */
export function DeferredCancel({ checkId }: { checkId: string }) {
  const { onCancel, cancelling, cancelFailed } = useCancelCheck(checkId);
  return (
    <>
      <CancelControl onCancel={onCancel} cancelling={cancelling} />
      <span role="status">{cancelFailed ? CANCEL_FAILED : null}</span>
    </>
  );
}
