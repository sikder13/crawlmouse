import { useRef, useState, type FormEvent } from 'react';
import { type TurnstileInstance } from '@marsidev/react-turnstile';
import { turnstileEnabled, TURNSTILE_SITE_KEY } from '@/lib/turnstile-client';

/** The page's words, one copy for v1's look and the long-form template's (lane L). */
export const TAKEDOWN_COPY = {
  title: 'Takedown request',
  intro:
    'If a public Crawlmouse report about your domain shouldn’t exist, submit this form. We’ll verify domain ownership before removing.',
  sent: 'Thanks. We received your request and will review within 2 business days.',
  domain: 'Domain',
  email: 'Your email',
  reason: 'Reason',
  submit: 'Submit request',
} as const;

const TAKEDOWN_ERRORS: Record<string, string> = {
  no_report_for_domain:
    'We don’t have a public report for that domain, so there’s nothing to take down.',
  rate_limited: 'Too many requests. Please try again later.',
  invalid_input: 'Please check the form and try again.',
  captcha_failed: 'Verification failed. Please try again.',
};

/**
 * The takedown form's state and its request, shared by both looks so they cannot send different
 * things: the fields, the Turnstile token, sending, the refusal sentence and the sent state.
 */
export function useTakedownForm() {
  const [domain, setDomain] = useState('');
  const [email, setEmail] = useState('');
  const [reason, setReason] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Always-on captcha when configured; the takedown route already verifies the supplied token.
  const [token, setToken] = useState<string | null>(null);
  const widgetRef = useRef<TurnstileInstance>(undefined);
  const needToken = turnstileEnabled(TURNSTILE_SITE_KEY);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await fetch('/api/takedown', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          domain,
          requesterEmail: email,
          reason,
          turnstileToken: token ?? undefined,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        // One-time token can't be reused on a retry — reset the widget + clear it.
        widgetRef.current?.reset();
        setToken(null);
        setError(
          TAKEDOWN_ERRORS[data.error as string] ??
            'Could not submit your request. Please try again.',
        );
        return;
      }
      setSubmitted(true);
    } finally {
      setBusy(false);
    }
  }

  return {
    domain,
    setDomain,
    email,
    setEmail,
    reason,
    setReason,
    submitted,
    error,
    busy,
    disabled: busy || (needToken && !token),
    widgetRef,
    setToken,
    handleSubmit,
  };
}
