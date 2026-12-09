import type { EmailLinkFlow, EmailLinkView } from '@/lib/v2/account/email-change-page';
import { LINK_FLOWS } from '@/lib/v2/account/link-cookie';
import { EMAIL_CHANGE_COPY } from '@/lib/v2/copy/email-change';
import { Button } from '../../Button';
import { Card } from '../../Card';
import { Heading } from '../../Heading';
import { PageShell } from '../../PageShell';
// D2 draws these pages as the invitation's door card (research/v2-small-pages.html, emailChange_*,
// emailUndo_*).
import door from '../invite/InviteScreen.module.css';

/**
 * The page an email-change link lands on (CC-27b D3), in the account door's single column. A live
 * link shows what the button does and a form that posts no field to the flow's API route; the token
 * is in an HttpOnly cookie, and nothing here holds it. No script: the form posts and the route
 * redirects back here with the answer.
 */
export function EmailLinkScreen({ flow, view }: { flow: EmailLinkFlow; view: EmailLinkView }) {
  const copy = EMAIL_CHANGE_COPY[flow];
  const [heading, line] =
    view.state === 'ready'
      ? [copy.ready.heading, copy.ready.lead(view.address)]
      : view.state === 'done'
        ? [copy.done.heading, copy.done.lead]
        : view.state === 'refused'
          ? [copy.title, copy.refused[view.code]]
          : [copy.unusable.heading, copy.unusable.lead];
  return (
    <PageShell header="app" footer={false}>
      <main className={door.main}>
        <Card as="section" className={door.card}>
          <Heading level={1} size="m" className={door.title}>
            {heading}
          </Heading>
          <p className={door.line} role={view.state === 'refused' ? 'alert' : undefined}>
            {line}
          </p>
          {view.state === 'ready' ? (
            <form method="post" action={LINK_FLOWS[flow].api}>
              <Button type="submit" variant="primary">
                {copy.ready.button}
              </Button>
            </form>
          ) : null}
        </Card>
      </main>
    </PageShell>
  );
}
