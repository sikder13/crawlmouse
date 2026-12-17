'use client';

import type { ReactNode, SyntheticEvent } from 'react';
import { track } from '../../../../lib/analytics';
import type { FindingTag } from '../../../analytics/funnel-props';
import { useAuditPage } from './AuditPage';

/**
 * A finding's fold (A-2): a `<details>` that sends one `finding_expanded {finding_type, severity,
 * surface, check_ref}` each time the reader opens it, and none when it closes. With no `finding`, or
 * in a preview (no audit page around it), it sends nothing.
 */
export function FindingFold({
  finding,
  className,
  children,
}: {
  finding: FindingTag | null;
  className?: string;
  children: ReactNode;
}) {
  const page = useAuditPage();
  const onToggle =
    finding && page
      ? (e: SyntheticEvent<HTMLDetailsElement>) => {
          if (!e.currentTarget.open) return;
          track('finding_expanded', {
            finding_type: finding.type,
            severity: finding.severity,
            surface: finding.surface,
            check_ref: page.checkRef,
          });
        }
      : undefined;
  return (
    <details className={className} onToggle={onToggle}>
      {children}
    </details>
  );
}
