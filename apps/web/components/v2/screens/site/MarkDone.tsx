'use client';

import { useState, type FormEvent } from 'react';
import posthog from 'posthog-js';
import { track } from '../../../../lib/analytics';
import type { ActionView } from '../../../../lib/v2/view/account-actions';
import { ActionControl } from '../account/ActionControl';
import { useLive } from '../account/LiveActions';

/**
 * Whether the page Mark done's form was sent back to says the mark stands: `marked_done`, or one of
 * the `marked_done_*` notices of a mark whose re-check was not queued (lib/v2/account/fixes.ts;
 * MarkDone.dom.test.tsx holds the two lists together).
 */
export function markStood(pageUrl: string): boolean {
  const notice = new URL(pageUrl).searchParams.get('notice') ?? '';
  return notice === 'marked_done' || notice.startsWith('marked_done_');
}

const capturing = () => posthog.__loaded && !posthog.has_opted_out_capturing();

/**
 * What the fix page says when the route refuses a mark (journey 6c), by its status; the button stays.
 * The route's codes: lib/v2/account/fixes.ts `markDone`, app/api/fixes/[id]/done/route.ts.
 */
export const MARK_REFUSED: Record<number, string> = {
  401: 'You were signed out. Sign in again, then mark it done.',
  402: 'This fix is on Pro; it can be marked done there.',
  404: 'This fix could not be found to mark.',
  409: 'This fix is already verified, so there is nothing to mark.',
  503: 'Checks are paused right now, so it was not marked. Try again later.',
};
const MARK_FAILED = 'It could not be marked done. Try again.';

/**
 * A fix's Mark done (an addition to the locked page), on a live page only.
 *
 * On the site page: while PostHog runs and capture is not opted out, the form is sent with fetch,
 * which follows the route's 303 to the site's page; when that page's notice says the mark stands, the
 * browser event `fix_done_confirmed {type}` is captured (a survey trigger, CC-41 D8), and the browser
 * then goes to that page, as the form would have. An answer that is not a redirect reloads the page,
 * and a fetch that fails sends the form itself. Otherwise the form posts as it always has.
 *
 * `inPlace`, on the fix page (journey 6c): `InPlaceMarkDone` below.
 */
export function MarkDone({
  action,
  fixType,
  inPlace = false,
}: {
  action: ActionView;
  fixType: string;
  inPlace?: boolean;
}) {
  const live = useLive();
  if (!live) return null;
  if (inPlace) return <InPlaceMarkDone action={action} fixType={fixType} />;
  const submit = async (e: FormEvent<HTMLElement>) => {
    const form = e.target;
    if (!(form instanceof HTMLFormElement) || !capturing()) return;
    e.preventDefault();
    let res: Response;
    try {
      // Form-encoded, as the form itself posts, so the route answers it as a form.
      const fields = [...new FormData(form)].map(([k, v]) => [k, String(v)]);
      res = await fetch(form.action, { method: 'POST', body: new URLSearchParams(fields) });
    } catch {
      form.submit();
      return;
    }
    if (!res.redirected) {
      window.location.reload();
      return;
    }
    if (res.ok && markStood(res.url)) track('fix_done_confirmed', { type: fixType });
    window.location.assign(res.url);
  };
  return (
    <span data-v2-addition="" onSubmit={submit}>
      <ActionControl action={action} variant="quiet" />
    </span>
  );
}

/**
 * The fix page's Mark done (journey 6c): JSON, then the page loaded again, which draws the state from
 * the data (a reload rather than the router, so the screen renders outside an app router too), or the
 * reason beside the button.
 */
function InPlaceMarkDone({ action, fixType }: { action: ActionView; fixType: string }) {
  const [refused, setRefused] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const submit = async (e: FormEvent<HTMLElement>) => {
    const form = e.target;
    if (!(form instanceof HTMLFormElement)) return;
    e.preventDefault();
    setSending(true);
    setRefused(null);
    try {
      const fields = Object.fromEntries([...new FormData(form)].map(([k, v]) => [k, String(v)]));
      const res = await fetch(form.action, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(fields),
      });
      if (!res.ok) {
        setRefused(MARK_REFUSED[res.status] ?? MARK_FAILED);
        return;
      }
      if (capturing()) track('fix_done_confirmed', { type: fixType });
      window.location.reload();
    } catch {
      setRefused(MARK_FAILED);
    } finally {
      setSending(false);
    }
  };
  return (
    <span data-v2-addition="" onSubmit={submit} aria-busy={sending || undefined}>
      <ActionControl action={action} variant="quiet" />
      {refused ? <span role="alert">{` ${refused}`}</span> : null}
    </span>
  );
}
