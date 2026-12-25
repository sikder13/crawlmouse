'use client';

import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { flushSync } from 'react-dom';
import {
  FEEDBACK_COPY as COPY,
  FEEDBACK_KINDS,
  FEEDBACK_MESSAGE_MAX,
} from '../../lib/v2/copy/feedback';
import { Button } from './Button';
import { Select } from './Select';
import field from './Field.module.css';
import styles from './FeedbackButton.module.css';

/** The attribute PostHog's feedback survey opens on (scripts/ops/posthog, `[cm]` Feedback). */
export const FEEDBACK_ATTRIBUTE = 'data-cm-feedback';

/** Where the form posts its JSON, and where the button itself posts when script does not run. */
export const FEEDBACK_ENDPOINT = '/api/feedback';

/** The attribute posthog-js sets on the button once a survey listens for its click. */
const SURVEY_LISTENING = 'PHWidgetSurveyClickListener';

/** How long a listening survey has to draw itself before our own form opens instead. */
export const SURVEY_WAIT_MS = 300;

/** The survey containers that show a survey now: posthog-js draws `.ph-survey` in a shadow root. */
const openSurveys = () =>
  [...document.querySelectorAll('[class*="PostHogSurvey"]')].filter((el) =>
    el.shadowRoot?.querySelector('.ph-survey'),
  );

type SendState = 'idle' | 'sending' | 'sent' | { error: keyof typeof COPY.errors };

/**
 * The account shell's "Feedback" button and its form (issue #499). The button is always drawn. A click
 * opens our form at once, unless a PostHog survey listens on the button: then the form waits
 * SURVEY_WAIT_MS and opens only if the click brought up no survey. Without script the button submits
 * its own small form, which the route answers with the page that gives the support address.
 */
export function FeedbackButton({ className }: { className?: string }) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const wait = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [state, setState] = useState<SendState>('idle');
  /** The form is not in the page until it is first opened. */
  const [drawn, setDrawn] = useState(false);

  useEffect(() => () => clearTimeout(wait.current), []);

  useEffect(() => {
    // Escape closes the form only: the phone menu, which listens on the document, stays open.
    const el = dialog.current;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') e.stopPropagation();
    };
    el?.addEventListener('keydown', onKey);
    return () => el?.removeEventListener('keydown', onKey);
  }, []);

  function open() {
    // What was typed before a close is kept; a sent message starts a new form.
    // Drawn before showModal, which moves focus to the form's first field.
    flushSync(() => {
      setDrawn(true);
      setState((s) => (s === 'sending' ? s : 'idle'));
    });
    if (!dialog.current?.open) dialog.current?.showModal();
  }

  function onPress(button: HTMLButtonElement) {
    clearTimeout(wait.current);
    if (!button.hasAttribute(SURVEY_LISTENING)) return open();
    const before = openSurveys();
    wait.current = setTimeout(() => {
      if (!openSurveys().some((s) => !before.includes(s))) open();
    }, SURVEY_WAIT_MS);
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (state === 'sending') return;
    const data = new FormData(e.currentTarget);
    const message = String(data.get('message') ?? '').trim();
    const kind = String(data.get('kind') ?? '');
    if (!message) return setState({ error: 'empty' });
    setState('sending');
    try {
      const res = await fetch(FEEDBACK_ENDPOINT, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ message, ...(kind ? { kind } : {}) }),
      });
      if (res.ok) return setState('sent');
      setState({
        error:
          res.status === 401 ? 'auth_required' : res.status === 429 ? 'rate_limited' : 'failed',
      });
    } catch {
      setState({ error: 'failed' });
    }
  }

  const close = () => dialog.current?.close();
  const error = typeof state === 'object' ? COPY.errors[state.error] : null;

  return (
    <>
      {/* The capture phase: PostHog's own click listener stops the event before it bubbles. */}
      <form method="post" action={FEEDBACK_ENDPOINT} className={styles.opener}>
        <button
          type="submit"
          className={className}
          aria-haspopup="dialog"
          data-v2-addition=""
          onClickCapture={(e) => {
            e.preventDefault();
            onPress(e.currentTarget);
          }}
          {...{ [FEEDBACK_ATTRIBUTE]: '' }}
        >
          {COPY.button}
        </button>
      </form>
      <dialog ref={dialog} className={styles.dialog} aria-labelledby={`${id}-title`}>
        {drawn ? (
          <h2 id={`${id}-title`} className={styles.title}>
            {COPY.title}
          </h2>
        ) : null}
        {!drawn ? null : state === 'sent' ? (
          <>
            <div role="status" className={styles.thanks}>
              <p>{COPY.thanks}</p>
              <p className={styles.detail}>{COPY.thanksDetail}</p>
            </div>
            <div className={styles.actions}>
              <Button onClick={close}>{COPY.close}</Button>
            </div>
          </>
        ) : (
          <form className={styles.form} onSubmit={submit} noValidate>
            <div className={field.stack}>
              <label htmlFor={`${id}-message`} className={field.label}>
                {COPY.message}
              </label>
              <textarea
                id={`${id}-message`}
                name="message"
                required
                maxLength={FEEDBACK_MESSAGE_MAX}
                aria-invalid={(error !== null && state !== 'sending') || undefined}
                aria-describedby={`${id}-error`}
                className={`${field.input} ${styles.message}`}
              />
            </div>
            <Select
              id={`${id}-kind`}
              name="kind"
              label={COPY.kind}
              options={[
                { value: '', label: COPY.noKind },
                ...FEEDBACK_KINDS.map((k) => ({ value: k, label: k })),
              ]}
            />
            <p id={`${id}-error`} role="alert" className={styles.error}>
              {error}
            </p>
            <div className={styles.actions}>
              <Button variant="quiet" onClick={close}>
                {COPY.cancel}
              </Button>
              <Button type="submit" busy={state === 'sending'} disabled={state === 'sending'}>
                {state === 'sending' ? COPY.sending : COPY.send}
              </Button>
            </div>
          </form>
        )}
      </dialog>
    </>
  );
}
