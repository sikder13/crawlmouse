import '../../../styles/v2/tokens.css';
import {
  AiReadinessCheckerLd,
  AiReadinessCheckerMain,
} from '@/app/ai-readiness-checker/AiReadinessChecker';
import { Button } from '@/components/v2/Button';
import { PageShell } from '@/components/v2/PageShell';
import { LOG_IN, MARKETING_NAV } from '@/components/v2/footer-links';
import { AuditForm } from '@/components/v2/screens/home/AuditForm';
import styles from './CheckerShell.module.css';

/**
 * `/ai-readiness-checker` on the v2 design (D2's v2-tools.html): the page's own content, drawn by
 * `CheckerShell.module.css` as the /check pages are drawn, with v2's audit form, which starts a v2
 * check (`POST /api/checks`), in place of v1's, whose route answers 410 once the cutover is on
 * (questions.md Q4). The words are the v1 component's own output, so a layout change cannot alter
 * them; `kept-pages.test.tsx` holds the markup equal to v1's.
 */
export function KeptAiReadinessChecker() {
  return (
    <div className={styles.frame} data-v2-checker-frame="">
      <PageShell
        nav={MARKETING_NAV}
        actions={
          <Button variant="quiet" href={LOG_IN.href}>
            {LOG_IN.label}
          </Button>
        }
      >
        <div className={styles.checker} data-v2-checker="" data-v1-content="">
          <AiReadinessCheckerLd />
          <AiReadinessCheckerMain
            form={<AuditForm fieldId="url" label="Start an audit" primary start />}
          />
        </div>
      </PageShell>
    </div>
  );
}
