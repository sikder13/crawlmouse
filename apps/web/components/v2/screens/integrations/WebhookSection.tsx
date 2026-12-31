'use client';

import { useRouter } from 'next/navigation';
import { useRef, useState, useTransition, type FormEvent } from 'react';
import {
  refusalLine,
  WEBHOOK_COPY as COPY,
  webhookFailureReason,
} from '../../../../lib/v2/copy/integrations';
import type { WebhookView } from '../../../../lib/v2/view/integrations';
import { Button } from '../../Button';
import { Card } from '../../Card';
import { Field } from '../../Field';
import { Heading } from '../../Heading';
import { StatusPill } from '../../StatusPill';
import { VisuallyHidden } from '../../VisuallyHidden';
import { useLive } from '../account/LiveActions';
import styles from './IntegrationsScreen.module.css';
import { ask, Confirm, NOTHING_SAID, SaidLine, ShownOnce, useOnce, type Said } from './tool-parts';

const ROUTE = '/api/integrations/webhook';

type Doing = 'save' | 'test' | 'turnOn' | 'rotate' | 'remove';

interface Props {
  data: WebhookView;
  /** A preview's signing secret, as just created. A live page has none to give. */
  secret?: string | null;
}

/**
 * The account's outgoing webhook (issue #767): save it, test it, replace its signing secret, remove
 * it. A preview draws the controls and they do nothing.
 */
export function WebhookSection(props: Props) {
  return useLive() ? <LiveSection {...props} /> : <Section {...props} refreshing={false} />;
}

/** Has the page read again after each change, so what is shown as stored is the database's. */
function LiveSection(props: Props) {
  const router = useRouter();
  const [refreshing, start] = useTransition();
  return (
    <Section {...props} refreshing={refreshing} onChanged={() => start(() => router.refresh())} />
  );
}

/** Each press sends one request; none where `onChanged` is missing. */
function Section({
  data,
  secret: given = null,
  refreshing,
  onChanged,
}: Props & { refreshing: boolean; onChanged?: () => void }) {
  /** Set on the press itself: a second one can come before the buttons are drawn disabled. */
  const sending = useRef(false);
  const form = useRef<HTMLFormElement>(null);
  const [doing, setDoing] = useState<Doing | null>(null);
  const [asking, setAsking] = useState<'rotate' | 'remove' | null>(null);
  const [said, setSaid] = useState<Said>(NOTHING_SAID);
  const [badUrl, setBadUrl] = useState(false);
  const [secret, setSecret] = useOnce<string | null>(given, null);
  const { saved } = data;
  const busy = doing !== null || refreshing;

  /** Sends one request, says what came of it, and has the page read again after a change. */
  const send = async (
    what: Doing,
    method: 'POST' | 'PUT' | 'DELETE',
    body: Readonly<Record<string, unknown>>,
  ) => {
    if (!onChanged || sending.current) return;
    sending.current = true;
    setDoing(what);
    setSaid(NOTHING_SAID);
    setBadUrl(false);
    const answer = await ask(ROUTE, method, body);
    const code = answer?.body?.code;
    if (answer?.ok && answer.body) {
      const key = answer.body.signing_secret;
      const created = answer.status === 201;
      if (typeof key === 'string') setSecret(key);
      else if (what !== 'test') setSecret(null);
      if (what === 'save') {
        // The box keeps what was just saved; the address is not shown again.
        const url = form.current?.elements.namedItem('url');
        if (url instanceof HTMLInputElement) url.value = '';
      }
      const { test } = answer.body;
      const done = {
        save: created ? COPY.said.created : COPY.said.changed,
        test: test === 'sent' ? COPY.said.sent : COPY.said.waiting,
        turnOn: COPY.said.turnedOn,
        rotate: COPY.said.rotated,
        remove: COPY.said.removed,
      }[what];
      setSaid({ text: done, bad: false });
      onChanged();
    } else if (what === 'test' && code === 'webhook_failed') {
      const { reason, retrying } = answer!.body!;
      setSaid({
        text: COPY.said.failed(webhookFailureReason(reason), retrying === true),
        bad: true,
      });
      // The failed attempt is stored, and shown as the webhook's state.
      onChanged();
    } else {
      const { message } = answer?.body ?? {};
      const refusedUrl = code === 'webhook_url_refused';
      setBadUrl(refusedUrl);
      setSaid({
        text: refusedUrl && typeof message === 'string' ? message : refusalLine(code),
        bad: true,
      });
    }
    setAsking(null);
    setDoing(null);
    sending.current = false;
  };

  const save = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fields = new FormData(e.currentTarget);
    const url = String(fields.get('url') ?? '').trim();
    void send('save', 'PUT', {
      ...(url === '' && saved ? {} : { url }),
      includeRecovery: fields.get('includeRecovery') === 'on',
    });
  };

  return (
    <Card as="section" className={styles.panel} data-v2-integration="webhook">
      <div className={styles.head}>
        <div>
          <Heading level={2} size="s" className={styles.h2}>
            {COPY.title}
          </Heading>
          <div className={`${styles.sub} ${styles.measure}`}>{data.body}</div>
        </div>
        <div className={styles.state}>
          <StatusPill state={data.status.state}>{data.status.label}</StatusPill>
        </div>
      </div>

      <form ref={form} className={styles.toolForm} onSubmit={save} noValidate>
        <div className={styles.field}>
          <Field
            id="webhook-url"
            name="url"
            type="url"
            label={saved ? COPY.newUrl : COPY.url}
            placeholder={COPY.placeholder}
            autoComplete="off"
            invalid={badUrl}
            describedBy={badUrl ? 'webhook-said webhook-url-hint' : 'webhook-url-hint'}
          />
          <p id="webhook-url-hint" className={styles.note}>
            {saved ? COPY.newUrlHint : COPY.urlHint}
          </p>
        </div>
        <label className={styles.tick}>
          {/* Drawn again when the stored choice changes, so it always starts from what is stored. */}
          <input
            key={String(saved?.includeRecovery)}
            type="checkbox"
            name="includeRecovery"
            defaultChecked={saved?.includeRecovery ?? true}
          />
          <span>{COPY.recovery}</span>
        </label>
        {asking ? null : (
          <div className={styles.controls}>
            <Button type="submit" disabled={busy} busy={doing === 'save'}>
              {doing === 'save' ? COPY.saving : saved ? COPY.saveChanges : COPY.save}
            </Button>
            {saved?.enabled ? (
              <Button
                onClick={() => void send('test', 'POST', {})}
                disabled={busy}
                busy={doing === 'test'}
              >
                {doing === 'test' ? COPY.testing : COPY.test}
                <VisuallyHidden>{` ${COPY.testContext}`}</VisuallyHidden>
              </Button>
            ) : null}
            {saved && !saved.enabled ? (
              <Button
                onClick={() => void send('turnOn', 'PUT', { enabled: true })}
                disabled={busy}
                busy={doing === 'turnOn'}
              >
                {COPY.turnOn}
              </Button>
            ) : null}
            {saved ? (
              <>
                <Button onClick={() => onChanged && setAsking('rotate')} disabled={busy}>
                  {COPY.rotate}
                </Button>
                <Button
                  variant="quiet"
                  onClick={() => onChanged && setAsking('remove')}
                  disabled={busy}
                >
                  {COPY.remove}
                  <VisuallyHidden>{` ${COPY.removeContext}`}</VisuallyHidden>
                </Button>
              </>
            ) : null}
          </div>
        )}
      </form>

      {asking ? (
        <Confirm
          key={asking}
          {...(asking === 'rotate' ? COPY.confirmRotate : COPY.confirmRemove)}
          busy={busy}
          onYes={() =>
            void (asking === 'rotate'
              ? send('rotate', 'PUT', { rotateSecret: true })
              : send('remove', 'DELETE', {}))
          }
          onNo={() => setAsking(null)}
        />
      ) : null}
      <SaidLine said={said} id="webhook-said" />
      {secret === null ? null : (
        <ShownOnce
          value={secret}
          label={COPY.secret.label}
          what={COPY.secret.what}
          note={COPY.secret.note}
          onDone={() => setSecret(null)}
        />
      )}
      {data.last ? <p className={styles.note}>{data.last}</p> : null}
    </Card>
  );
}
