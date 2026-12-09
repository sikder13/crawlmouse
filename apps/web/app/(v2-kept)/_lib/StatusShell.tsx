import '../../../styles/v2/tokens.css';
import type { ReactNode } from 'react';
import { Button } from '@/components/v2/Button';
import { PageShell } from '@/components/v2/PageShell';
import { LOG_IN, MARKETING_NAV } from '@/components/v2/footer-links';
import { withoutV1Chrome } from './v1-chrome';
import styles from './StatusShell.module.css';

/**
 * `/status` on the v2 design (D2's v2-pages.html, handoff footer-pages.md §4): the narrow long-form
 * column, the two facts as cards. The words are the v1 page's own output, its header and footer
 * taken out, so a layout change cannot alter them; `kept-pages.test.tsx` holds the markup equal to
 * v1's. `StatusShell.module.css` draws it, as `LegalShell` draws the legal pages.
 */
export function statusPage(page: ReactNode) {
  return (
    <div className={styles.frame} data-v2-status-frame="">
      <PageShell
        nav={MARKETING_NAV}
        actions={
          <Button variant="quiet" href={LOG_IN.href}>
            {LOG_IN.label}
          </Button>
        }
      >
        <div className={styles.status} data-v2-status="" data-v1-content="">
          {withoutV1Chrome(page)}
        </div>
      </PageShell>
    </div>
  );
}
