'use client';

import { useCallback, useRef, useState } from 'react';
import { turnstileEnabled, TURNSTILE_SITE_KEY } from '@/lib/turnstile-client';
import { auditHref } from '../../../../lib/v2/view/audit-hrefs';
import { START_COPY, startCheck, type StartRequest } from './start-check';

export type StartMessage = { kind: 'error' | 'ok'; text: string };

/**
 * Starting an audit from a control: one `POST /api/checks` per press, and the audit's page on the
 * answer. Each press mints its own request id; when the route asks for the person check, `onToken`
 * is set and its token goes with the same request id, so the two attempts name one check. A refusal
 * is `message`, in the words the route or `START_COPY` gives it, and starts nothing. `onRefused` is
 * told of one, and must keep its identity between renders.
 */
export function useStartCheck(onRefused?: () => void) {
  const [message, setMessage] = useState<StartMessage | null>(null);
  const [busy, setBusy] = useState(false);
  /** `busy` as of now: a second press can come before the first one's state is drawn. */
  const starting = useRef(false);
  /** The request waiting for the person check's token. */
  const [waiting, setWaiting] = useState<StartRequest | null>(null);

  const refuse = useCallback(
    (text: string) => {
      starting.current = false;
      setBusy(false);
      setWaiting(null);
      setMessage({ kind: 'error', text });
      onRefused?.();
    },
    [onRefused],
  );

  const send = useCallback(
    async (request: StartRequest) => {
      const outcome = await startCheck(request);
      if (outcome.ok) {
        window.location.assign(auditHref(outcome.checkId));
        return;
      }
      // Asked once per press: a second ask, or no widget to answer with, is a failed check.
      if (outcome.code === 'captcha_required') {
        if (request.turnstileToken === undefined && turnstileEnabled(TURNSTILE_SITE_KEY)) {
          setMessage({ kind: 'ok', text: START_COPY.captcha_required });
          setWaiting(request);
          return;
        }
        refuse(START_COPY.captcha_failed);
        return;
      }
      refuse(outcome.sentence ?? START_COPY[outcome.code]);
    },
    [refuse],
  );

  const onToken = useCallback(
    (token: string | null) => {
      if (!waiting) return;
      const request = waiting;
      setWaiting(null);
      if (token === null) refuse(START_COPY.captcha_failed);
      else void send({ ...request, turnstileToken: token });
    },
    [waiting, refuse, send],
  );

  /** Starts an audit of `url`, saying `note` while it does. A press while one starts is ignored. */
  const begin = (url: string, note: string) => {
    if (starting.current) return;
    starting.current = true;
    setBusy(true);
    setMessage({ kind: 'ok', text: note });
    void send({ url, requestId: crypto.randomUUID() });
  };

  return { message, setMessage, busy, begin, onToken: waiting ? onToken : null };
}
