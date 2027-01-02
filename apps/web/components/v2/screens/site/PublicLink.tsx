'use client';

import { useState } from 'react';
import { SITE_COPY } from '../../../../lib/v2/copy/site';
import { newAction } from '../../../../lib/v2/last-action';
import type { ActionView } from '../../../../lib/v2/view/account-actions';
import type { SitePublicLink } from '../../../../lib/v2/view/site';
import { Button } from '../../Button';
import { VisuallyHidden } from '../../VisuallyHidden';
import { ActionControl } from '../account/ActionControl';
import { useLive } from '../account/LiveActions';
import { CopyText } from '../segment/CopyText';
import { ShareLinkControls } from './ShareLinkControls';

const COPY = SITE_COPY.publicLink;

/** What a refused mint says: the codes with a remedy of their own, and a general sentence. */
export function mintRefusal(code: unknown): string {
  if (code === 'auth_required') return COPY.signedOut;
  if (code === 'host_taken_down') return COPY.withdrawn;
  if (code === 'captcha_required' || code === 'captcha_failed') return COPY.capped;
  if (code === 'check_partial' || code === 'check_not_finished') return COPY.notFinished;
  return COPY.failed;
}

/**
 * The site's public link: Copy and Open once there is one that is not revoked, and Create for a seat that may publish
 * (F-123). Creating posts to the guarded mint route, which decides, and the page is then read again.
 */
export function PublicLinkControl({
  link,
  open,
  timeZone,
}: {
  link: SitePublicLink;
  open: ActionView | null;
  /** The account's zone, for the link's expiry. */
  timeZone: string;
}) {
  const live = useLive();
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState('');
  /** Null until the link's settings are read. */
  const [revoked, setRevoked] = useState<boolean | null>(null);

  const create = async (checkId: string) => {
    newAction();
    setBusy(true);
    setSaid('');
    try {
      const res = await fetch('/api/reports/mint', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ checkId }),
      });
      if (res.ok) {
        // Still busy: the page that comes has the link.
        window.location.reload();
        return;
      }
      const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
      setSaid(mintRefusal(body?.error));
    } catch {
      setSaid(COPY.failed);
    }
    setBusy(false);
  };

  const slugOf = (url: string) => /\/r\/([A-Za-z0-9_-]{1,64})(?:[?#]|$)/.exec(url)?.[1] ?? null;

  // S-13: a copy of the link by its owner is one `report_shared`, sent by the server.
  const copied = async (url: string) => {
    const slug = slugOf(url);
    if (!slug) return;
    await fetch(`/api/reports/${slug}/share-control`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ copied: true }),
    }).catch(() => {});
  };

  const slug = link.url ? slugOf(link.url) : null;
  // A preview, and an address with no settings of its own, has nothing to wait for.
  const usable = slug && live ? revoked === false : true;

  return (
    <>
      {link.url && usable ? (
        <CopyText text={link.url} onCopied={() => void copied(link.url!)}>
          {COPY.copy}
        </CopyText>
      ) : null}
      {open && usable ? <ActionControl action={open} variant="quiet" /> : null}
      {link.mintCheckId ? (
        <Button
          variant="quiet"
          size="sm"
          disabled={busy}
          busy={busy}
          onClick={live ? () => void create(link.mintCheckId!) : undefined}
        >
          {busy ? COPY.creating : link.url ? COPY.update : COPY.create}
        </Button>
      ) : null}
      {busy || said ? (
        <span role="status">{busy ? <VisuallyHidden>{COPY.creating}</VisuallyHidden> : said}</span>
      ) : null}
      {slug && live ? (
        <ShareLinkControls slug={slug} timeZone={timeZone} onRevoked={setRevoked} />
      ) : null}
    </>
  );
}
