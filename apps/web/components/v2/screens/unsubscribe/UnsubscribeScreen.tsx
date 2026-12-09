import { Button } from '../../Button';
import { Card } from '../../Card';
import { Heading } from '../../Heading';
import { PageShell } from '../../PageShell';
import { UNSUBSCRIBE_COPY, type UnsubscribePageView } from '../../../../lib/v2/mail/unsubscribe';
// D2 draws the invitation and this page as the same door card (research/v2-small-pages.html).
import styles from '../invite/InviteScreen.module.css';

/**
 * Where an alert or summary email's footer link lands, in D2's door card (un_*). The ask state's
 * form is a plain POST, so it works with and without JavaScript; the other states are one line.
 */
export function UnsubscribeScreen({ view }: { view: UnsubscribePageView }) {
  return (
    <PageShell>
      <main className={styles.main}>
        <Card as="section" className={styles.card}>
          <Heading level={1} size="m" className={styles.title}>
            {UNSUBSCRIBE_COPY.title}
          </Heading>
          <p className={styles.line}>{view.text}</p>
          {view.state === 'ask' ? (
            <>
              <form method="post" action="/api/unsubscribe">
                <input type="hidden" name="t" value={view.token} />
                <Button type="submit" variant="primary">
                  {UNSUBSCRIBE_COPY.button}
                </Button>
              </form>
              {/* D2's note (data-add in un_ask_*): what the press stops, and what it does not. */}
              <p className={styles.note} data-v2-addition="">
                {UNSUBSCRIBE_COPY.scope[view.kind]}
              </p>
            </>
          ) : null}
        </Card>
      </main>
    </PageShell>
  );
}
