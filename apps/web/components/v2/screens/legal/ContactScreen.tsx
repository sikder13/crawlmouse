import { SUPPORT_EMAIL } from '@/lib/v2/copy/support';
import { LongformScreen } from './LongformScreen';

/**
 * `/contact` on the long-form template: the support address, how soon we reply, and the pages that
 * answer the other reasons to write. The privacy link names a section of `/privacy` by the id its
 * heading carries there (`PrivacyScreen`); `app/contact/page.test.tsx` holds the two together.
 */
export function ContactScreen() {
  return (
    <LongformScreen
      title="Contact"
      intro={
        <>
          <p>
            <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>
          </p>
          <p>We reply within one business day.</p>
          <ul>
            <li>
              <a href="/privacy#how-to-exercise-your-rights-and-our-timelines">Privacy requests</a>
            </li>
            <li>
              <a href="/takedown">Takedown</a>
            </li>
            <li>
              <a href="/bot">Our crawler</a>
            </li>
            <li>
              <a href="/status">Status</a>
            </li>
          </ul>
        </>
      }
    />
  );
}
