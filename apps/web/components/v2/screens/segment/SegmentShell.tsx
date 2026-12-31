import type { ReactNode } from 'react';
import { Button } from '../../Button';
import { ButtonLink } from '../../ButtonLink';
import type { SegmentFrame } from '../../../../lib/v2/view/segment/frame';
import { ResultShell } from '../result/ResultScreen';
import { KeepBar, type InlineKeep } from '../result/KeepBar';
import { PageHead } from '../result/PageHead';
import { SegmentTabs } from './SegmentTabs';
import layout from '../../layout.module.css';
import styles from './SegmentScreen.module.css';

/**
 * A segment page's frame (d1/092): the result page's header with "Share with client", the crumb,
 * the section tabs, the page's content, the keep bar in the flow after it, and the back and next links. The next link is the
 * page's orange element when the page has no free fix to copy (FACTS orange convention).
 */
export function SegmentShell({
  frame,
  keep,
  nextPrimary,
  children,
}: {
  frame: SegmentFrame;
  keep: InlineKeep | null;
  nextPrimary: boolean;
  children: ReactNode;
}) {
  const last = frame.key === 'changes';
  return (
    <ResultShell
      signedIn={frame.keptUntil === null}
      share={{ keptUntil: frame.keptUntil, label: 'Share with client' }}
      // 092 draws Re-run on the overview only; it stays here so no page loses a request it made.
      rerun
      mainClassName={styles.main}
    >
      <PageHead domain={frame.domain} overview={frame.tabs[0]!.href} title={frame.title} />
      <SegmentTabs tabs={frame.tabs} />
      {children}
      {keep && frame.keptUntil ? (
        <KeepBar domain={frame.domain} expires={frame.keptUntil} inline={keep} />
      ) : null}
      <div className={`${layout.row} ${styles.nav}`}>
        {/* Crawler access is the first section: its back link leads to the overview, on the client. */}
        {frame.key === 'access' ? (
          <ButtonLink variant="quiet" href={frame.back.href}>
            {frame.back.label}
          </ButtonLink>
        ) : (
          <Button variant="quiet" href={frame.back.href}>
            {frame.back.label}
          </Button>
        )}
        <Button
          variant={last ? 'quiet' : nextPrimary ? 'primary' : 'default'}
          href={frame.next.href}
        >
          {frame.next.label}
        </Button>
      </div>
    </ResultShell>
  );
}
