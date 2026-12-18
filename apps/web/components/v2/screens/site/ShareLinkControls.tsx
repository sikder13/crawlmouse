'use client';

import { useEffect, useState } from 'react';
import { Button } from '../../Button';

const CHOICES = [1, 7, 30, 90] as const;

interface Control {
  expiresAt: string | null;
  revokedAt: string | null;
}

const day = (iso: string) =>
  new Date(iso).toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' });

/**
 * S-13: the owner's controls for a public share link: set when it expires, revoke it, and restore a
 * link they revoked. The server decides who may change it; this only asks.
 */
export function ShareLinkControls({ slug }: { slug: string }) {
  const [control, setControl] = useState<Control | null>(null);
  const [said, setSaid] = useState('');
  const [busy, setBusy] = useState(false);
  const path = `/api/reports/${slug}/share-control`;

  useEffect(() => {
    let alive = true;
    fetch(path)
      .then(async (res) => (res.ok ? ((await res.json()) as Control) : null))
      .then((c) => alive && c && setControl({ expiresAt: c.expiresAt, revokedAt: c.revokedAt }))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [path]);

  const send = async (body: object) => {
    setBusy(true);
    setSaid('');
    try {
      const res = await fetch(path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        setSaid('That did not save. Try again.');
        return;
      }
      const c = (await res.json()) as Control;
      setControl({ expiresAt: c.expiresAt, revokedAt: c.revokedAt });
      setSaid('Saved');
    } catch {
      setSaid('That did not save. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const revoked = control?.revokedAt != null;
  return (
    <span data-v2-share-controls="">
      <label>
        Link expires{' '}
        <select
          aria-label="When the share link expires"
          disabled={busy || revoked}
          defaultValue=""
          onChange={(e) => {
            const v = e.target.value;
            if (v === '') return;
            void send({ expiresInDays: v === 'never' ? null : Number(v) });
          }}
        >
          <option value="">
            {control?.expiresAt ? `on ${day(control.expiresAt)}` : 'Choose…'}
          </option>
          {CHOICES.map((d) => (
            <option key={d} value={d}>
              in {d} {d === 1 ? 'day' : 'days'}
            </option>
          ))}
          <option value="never">never</option>
        </select>
      </label>{' '}
      {revoked ? (
        <Button
          variant="quiet"
          size="sm"
          disabled={busy}
          onClick={() => void send({ revoked: false })}
        >
          Restore link
        </Button>
      ) : (
        <Button
          variant="quiet"
          size="sm"
          disabled={busy}
          onClick={() => void send({ revoked: true })}
        >
          Revoke link
        </Button>
      )}
      {said ? <span role="status">{said}</span> : null}
    </span>
  );
}
