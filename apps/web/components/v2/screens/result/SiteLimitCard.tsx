'use client';

import { Card } from '../../Card';
import layout from '../../layout.module.css';
import { track } from '../../../../lib/analytics';
import { useAuditPage } from './AuditPage';
import styles from './ResultScreen.module.css';

/**
 * Note 177: on a first audit the site's own setting limited, what Pro does there that Free does not.
 * Each clause is a built capability (`lib/v2/view/capabilities.ts`): `continued_checks`,
 * `weekly_checks`, `change_emails`. The link is the pricing page's, where Choose Pro is.
 */
export const SITE_LIMIT_PRO = {
  title: 'Pro finishes this at your site’s pace',
  body: 'A Pro check that runs out of time continues an hour later, at the pace your site asks for, until the crawl is done. Pro checks your site every week and emails you when what crawlers get back changes.',
  link: { label: 'See plans', href: '/pricing' },
  capabilities: ['continued_checks', 'weekly_checks', 'change_emails'],
} as const;

export function SiteLimitCard({ whose }: { whose: 'site' }) {
  const page = useAuditPage();
  return (
    <Card as="section" tone="sunken" data-v2-addition="">
      <h2 className={styles.small}>{SITE_LIMIT_PRO.title}</h2>
      <p className={layout.mut}>{SITE_LIMIT_PRO.body}</p>
      <a
        href={SITE_LIMIT_PRO.link.href}
        onClick={() => {
          if (page) track('first_audit_pro_card_click', { whose, check_ref: page.checkRef });
        }}
      >
        {SITE_LIMIT_PRO.link.label}
      </a>
    </Card>
  );
}
