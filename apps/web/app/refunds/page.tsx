import type { Metadata } from 'next';
import { LongformScreen } from '@/components/v2/screens/legal/LongformScreen';
import { REFUND_POLICY } from '@/lib/v2/copy/deletion';
import { directBuyPublic } from '@/lib/v2/sprint-flags';

const TITLE = 'Refunds and cancelling';

/**
 * Not indexed, and not in the sitemap, until V2_DIRECT_BUY is on for everyone: only Plan & billing
 * links here before then. Read at build time, as this page is static.
 */
export const metadata: Metadata = {
  title: TITLE,
  description:
    'How to cancel a paid Crawlmouse plan, how long you keep access after you cancel, and when a payment is refunded, as our Terms of Service say.',
  alternates: { canonical: '/refunds' },
  ...(directBuyPublic() ? {} : { robots: { index: false, follow: true } }),
};

/**
 * `/refunds` (S-644): the refund and cancelling policy of section 8 of the Terms, in its words, and
 * one line on what the product does when the paid period ends. `refunds.test.tsx` lists each
 * sentence with what it stands on.
 */
export default function RefundsPage() {
  return (
    <LongformScreen
      title={TITLE}
      intro={
        <p>
          This page repeats what section 8 of our <a href="/terms">Terms of Service</a> says about
          paid plans. If the two ever differ, the Terms apply.
        </p>
      }
      sections={[
        {
          heading: 'Cancelling',
          body: (
            <>
              <p>
                A paid plan renews automatically each term until you cancel. You can cancel anytime,
                from <a href="/settings/plan">Plan &amp; billing</a> in Settings.
              </p>
              <p>
                Your access continues until the end of the period you&rsquo;ve already paid for.
              </p>
              <p>Then your account becomes Free. Nothing is deleted.</p>
            </>
          ),
        },
        {
          heading: 'Refunds',
          body: (
            <>
              <p>{REFUND_POLICY}</p>
              <p>
                Please contact <a href="mailto:support@crawlmouse.com">support@crawlmouse.com</a>{' '}
                before initiating a chargeback so we can resolve the issue.
              </p>
            </>
          ),
        },
      ]}
    />
  );
}
