'use client';

import { Button } from '../../../../components/v2/Button';
import { CANCEL } from '../../../../components/v2/screens/crawl/CrawlScreen';
import { AuditNotice } from '../../../../components/v2/screens/result/ResultStates';
import { CANCEL_FAILED } from '../../../../lib/v2/view/crawl';
import { useCancelCheck } from './use-cancel';

/**
 * The page of a deferred check (R1, owner choice d): what finished, labelled partial, with the
 * Cancel control the running page has, in the same place (the header) with the same words, route
 * and failure sentence.
 */
export function DeferredNotice({
  checkId,
  domain,
  title,
  lines,
}: {
  checkId: string;
  domain: string;
  title: string;
  lines: readonly string[];
}) {
  const { onCancel, cancelling, cancelFailed } = useCancelCheck(checkId);
  return (
    <AuditNotice
      domain={domain}
      title={title}
      lines={lines}
      action={null}
      actions={
        <Button variant="quiet" size="sm" onClick={onCancel} disabled={cancelling}>
          {CANCEL}
        </Button>
      }
    >
      <div role="status">{cancelFailed ? <p>{CANCEL_FAILED}</p> : null}</div>
    </AuditNotice>
  );
}
