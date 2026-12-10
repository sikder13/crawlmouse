import { DELETE_COPY, deletionMoney, LINK_STATES, RESTORE_COPY } from '@/lib/v2/copy/deletion';
import { LINK_FLOWS } from '@/lib/v2/account/link-cookie';
import type { DeletionFlow, DeletionLinkView } from '@/lib/v2/account/deletion-link';
import { Button } from '../../Button';
import { Card } from '../../Card';
import { Heading } from '../../Heading';
import { PageShell } from '../../PageShell';
import layout from '../../layout.module.css';
import styles from '../check-email/Door.module.css';
// D2 draws a link's refusals as the invitation's door card (research/v2-small-pages.html, del_*,
// res_*); it does not draw the pages a working link opens, which keep the account door's layout.
import door from '../invite/InviteScreen.module.css';

const DATE = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

/**
 * The page a deletion's confirmation link or restore link opens (D4). It names the accounts the
 * button acts on and what happens; its form posts no field, so the token stays in its cookie and is
 * in no URL or HTML. With no usable link, or after the button was pressed, it says which.
 */
export function DeletionScreen({ flow, view }: { flow: DeletionFlow; view: DeletionLinkView }) {
  const deleting = flow === 'deleteConfirm';
  if (!view.ok) {
    const state = LINK_STATES[view.code] ?? LINK_STATES.invalid_link!;
    return (
      <PageShell header="app" footer={false}>
        <main className={door.main}>
          <Card as="section" className={door.card}>
            <Heading level={1} size="m" className={door.title}>
              {state.title}
            </Heading>
            <p className={door.line}>{state.body}</p>
          </Card>
        </main>
      </PageShell>
    );
  }
  return (
    <PageShell header="app" footer={false}>
      <main className={`${layout.wrap} ${styles.main}`}>
        <section className={styles.column}>
          <>
            <Heading level={1} size="m">
              {deleting ? DELETE_COPY.title : RESTORE_COPY.title}
            </Heading>
            <p className={styles.lead}>
              {deleting ? DELETE_COPY.lead(view.accounts.length) : RESTORE_COPY.lead}
            </p>
            <Card className={styles.card}>
              <ul className={styles.cardBody}>
                {view.accounts.map((a) => {
                  // What happens to this account's plan, by its state (`deletionMoney`); nothing
                  // for an account with no plan, or with a plan in any state it does not name.
                  const money = deleting ? deletionMoney(a.subscription) : null;
                  return (
                    <li key={a.id} data-account={a.id}>
                      <span className={styles.monoStrong}>{a.host}</span>
                      {money === null
                        ? null
                        : money.map((line) => (
                            <p key={line} className={styles.cardBody}>
                              {line}
                            </p>
                          ))}
                    </li>
                  );
                })}
              </ul>
            </Card>
            {deleting ? (
              <>
                {DELETE_COPY.whatFor(view.accounts.length).map((line) => (
                  <p key={line} className={styles.cardBody}>
                    {line}
                  </p>
                ))}
              </>
            ) : (
              <>
                {view.purgeAfter ? (
                  <p className={styles.cardBody}>
                    {RESTORE_COPY.until(DATE.format(new Date(view.purgeAfter)))}
                  </p>
                ) : null}
                <p className={styles.cardBody}>{RESTORE_COPY.money}</p>
              </>
            )}
            <form method="post" action={LINK_FLOWS[flow].api} className={styles.actions}>
              <Button type="submit" variant="primary">
                {deleting ? DELETE_COPY.button(view.accounts.length) : RESTORE_COPY.button}
              </Button>
            </form>
          </>
        </section>
      </main>
    </PageShell>
  );
}
