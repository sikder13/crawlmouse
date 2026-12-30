import type { ReactNode } from 'react';
import { Button } from '../../Button';
import { CopyText, type CopiedFix } from './CopyText';
import layout from '../../layout.module.css';
import styles from './SegmentScreen.module.css';

/**
 * What a reader does with an open fix's packet, wherever it is shown (a segment's open fix, the fix
 * page): copy it as a prompt, or ask for it to be emailed, which needs an account and so opens the
 * keep bar (`ask`). A page adds its own last actions as children.
 */
export function PacketActions({
  prompt,
  primary,
  ask,
  className,
  fix,
  children,
}: {
  prompt: string;
  /** The fix the packet is for: a copy sends `fix_copied` (A-2). */
  fix?: CopiedFix;
  /** The copy button is the page's orange element (FACTS orange convention). */
  primary: boolean;
  /** Null where there is no keep bar to open (a kept audit): the email ask is then left out. */
  ask: string | null;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <div className={[layout.row, styles.packetActions, className].filter(Boolean).join(' ')}>
      <CopyText
        text={prompt}
        ariaLabel="Copy as a prompt for your coding tool"
        variant={primary ? 'primary' : 'default'}
        size="md"
        {...(fix ? { fix } : {})}
      >
        Copy as a prompt
      </CopyText>
      {ask ? (
        <Button variant="quiet" size="sm" href={ask}>
          Email this fix to my developer
        </Button>
      ) : null}
      {children}
    </div>
  );
}
