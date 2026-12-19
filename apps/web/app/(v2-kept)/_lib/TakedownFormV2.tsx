'use client';

import { useEffect, useRef } from 'react';
import { Turnstile } from '@/components/ui/Turnstile';
import lf from '@/components/v2/longform/longform.module.css';
import { TAKEDOWN_COPY as COPY, useTakedownForm } from '@/app/takedown/useTakedownForm';

/**
 * The takedown form on D2's long-form template (lane L): each label tied to its field, the
 * Turnstile widget above the button, a refusal announced in a red panel with the fields kept as
 * typed, the button busy while sending, and the confirmation announced. Its state, its request and
 * its words are v1's (`useTakedownForm`), so the two looks cannot send or say different things.
 * Focus moves to the refusal when one arrives and to the confirmation when the request is sent, so
 * a keyboard or screen-reader user is where the answer is.
 */
export function TakedownFormV2() {
  const f = useTakedownForm();
  const sent = useRef<HTMLDivElement>(null);
  const refused = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (f.submitted) sent.current?.focus();
  }, [f.submitted]);
  useEffect(() => {
    if (f.error) refused.current?.focus();
  }, [f.error]);
  return (
    <div className={`${lf.lf} ${lf.narrowPage}`} data-v2-longform="">
      <div className={lf.grid}>
        <main className={lf.article}>
          <header className={lf.head}>
            <h1>{COPY.title}</h1>
            <p className={lf.lead}>{COPY.intro}</p>
          </header>
          {f.submitted ? (
            <div className={`${lf.box} ${lf.formBox}`} role="status" tabIndex={-1} ref={sent}>
              <p>{COPY.sent}</p>
            </div>
          ) : (
            <form onSubmit={f.handleSubmit} className={`${lf.box} ${lf.formBox}`}>
              <div className={lf.field}>
                <label htmlFor="takedown-domain">{COPY.domain}</label>
                <input
                  id="takedown-domain"
                  className={lf.input}
                  value={f.domain}
                  onChange={(e) => f.setDomain(e.target.value)}
                  placeholder="example.com"
                  required
                />
              </div>
              <div className={lf.field}>
                <label htmlFor="takedown-email">{COPY.email}</label>
                <input
                  id="takedown-email"
                  className={lf.input}
                  type="email"
                  value={f.email}
                  onChange={(e) => f.setEmail(e.target.value)}
                  placeholder="you@example.com"
                  required
                />
              </div>
              <div className={lf.field}>
                <label htmlFor="takedown-reason">{COPY.reason}</label>
                <textarea
                  id="takedown-reason"
                  className={lf.input}
                  value={f.reason}
                  onChange={(e) => f.setReason(e.target.value)}
                  required
                  minLength={10}
                  rows={4}
                />
              </div>
              <div className={lf.field}>
                <Turnstile ref={f.widgetRef} onToken={f.setToken} />
              </div>
              {f.error ? (
                <div className={lf.refused} role="alert" tabIndex={-1} ref={refused}>
                  <span className={lf.mark} aria-hidden="true">
                    !
                  </span>
                  {f.error}
                </div>
              ) : null}
              <button
                type="submit"
                className={lf.submit}
                disabled={f.disabled}
                aria-busy={f.busy ? true : undefined}
              >
                {f.busy ? <span className={lf.spin} aria-hidden="true" /> : null}
                {COPY.submit}
              </button>
            </form>
          )}
        </main>
      </div>
    </div>
  );
}
