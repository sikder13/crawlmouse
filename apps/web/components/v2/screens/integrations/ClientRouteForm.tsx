import type { ReactNode } from 'react';
import { Button } from '../../Button';
import { Card } from '../../Card';
import { Field, type FieldProps } from '../../Field';
import { ROUTING_COPY } from '../../../../lib/v2/copy/client-routing';
import {
  ROUTE_FORM_ANCHOR,
  type ClientRouteFormView,
} from '../../../../lib/v2/view/client-routing';
import shared from '../account/AccountScreen.module.css';
import { CardHead } from '../account/parts';
import { PostForm } from '../account/PostForm';
import board from '../agency/BoardTable.module.css';
import styles from './IntegrationsScreen.module.css';

const F = ROUTING_COPY.form;

function Tick({ name, on = false, children }: { name: string; on?: boolean; children: ReactNode }) {
  return (
    <label className={styles.tick}>
      <input type="checkbox" name={name} defaultChecked={on} />
      <span>{children}</span>
    </label>
  );
}

function Hinted({ hint, ...field }: FieldProps & { hint: string }) {
  return (
    <div className={styles.field}>
      <Field {...field} autoComplete="off" describedBy={`${field.id}-hint`} />
      <p id={`${field.id}-hint`} className={board.note}>
        {hint}
      </p>
    </div>
  );
}

/**
 * One client's alert route, opened from its row's Change or Set up (issue #647). It posts to the
 * site's `alert-route`. A stored webhook is named by its last characters or its host, and its field
 * is empty: the address is not sent to the page.
 */
export function ClientRouteForm({ form }: { form: ClientRouteFormView }) {
  return (
    <Card as="section" className={shared.panel}>
      <div id={ROUTE_FORM_ANCHOR} className={board.anchor}>
        <CardHead title={form.title} />
      </div>
      <PostForm action={form.action} method="PUT" className={styles.routeForm}>
        <div>
          <Tick name="enabled" on={form.enabled}>
            {F.enabled}
          </Tick>
          <p className={board.note}>{F.enabledHint}</p>
        </div>
        <Hinted
          id="route-contacts"
          name="contacts"
          label={F.contacts}
          hint={F.contactsHint}
          defaultValue={form.contacts}
        />
        <Hinted
          id="route-slack"
          name="slackWebhookUrl"
          type="url"
          label={F.slack}
          placeholder={F.slackPlaceholder}
          hint={form.slackHint}
        />
        <Hinted
          id="route-slack-label"
          name="slackLabel"
          label={F.slackLabel}
          hint={F.slackLabelHint}
          defaultValue={form.slackLabel}
        />
        {form.hasSlack ? <Tick name="clearSlack">{F.clearSlack}</Tick> : null}
        <Hinted
          id="route-webhook"
          name="webhookUrl"
          type="url"
          label={F.webhook}
          placeholder={F.webhookPlaceholder}
          hint={form.webhookHint}
        />
        {form.hasWebhook ? <Tick name="clearWebhook">{F.clearWebhook}</Tick> : null}
        <div className={styles.routeActions}>
          <Button type="submit" variant="primary">
            {F.save}
          </Button>
          <Button href={form.close} variant="quiet">
            {F.close}
          </Button>
        </div>
      </PostForm>
    </Card>
  );
}
