'use client';

import { useEffect, useState } from 'react';
import { dateTimeZoned } from '../../../../lib/v2/format';
import { newAction, onNewAction } from '../../../../lib/v2/last-action';
import { Button } from '../../Button';
import styles from './ShareLinkControls.module.css';

/** The select's label, as shown and as a screen reader hears it. */
const EXPIRY_LABEL = 'Public link expires';
const CHOICES = [1, 7, 30, 90] as const;

interface Control {
  expiresAt: string | null;
  revokedAt: string | null;
}

type Loaded = { state: 'loading' } | { state: 'ready'; control: Control } | { state: 'failed' };

/**
 * S-13: the owner's controls for a public share link: set when it expires, revoke it, and restore a
 * link they revoked. The server decides who may change it; this only asks.
 *
 * Until the link's settings are read, nothing here can be changed: a revoked link must not look
 * active, and a change made before the read came back would be overwritten by it.
 *
 * The expiry is shown in `timeZone`, the account's, and names it; the browser's zone is not read.
 *
 * `onRevoked` is told whether the link is revoked, once that is read and each time it changes; a link
 * whose settings cannot be read is not said to be.
 */
export function ShareLinkControls({
  slug,
  timeZone,
  onRevoked,
}: {
  slug: string;
  timeZone: string;
  onRevoked?: (revoked: boolean) => void;
}) {
  const [loaded, setLoaded] = useState<Loaded>({ state: 'loading' });
  const [said, setSaid] = useState('');
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const path = `/api/reports/${slug}/share-control`;

  useEffect(() => {
    let alive = true;
    setLoaded({ state: 'loading' });
    fetch(path)
      .then(async (res) => (res.ok ? ((await res.json()) as Control) : null))
      .then((c) => {
        if (!alive) return;
        setLoaded(
          c && (c.expiresAt === null || typeof c.expiresAt === 'string')
            ? {
                state: 'ready',
                control: { expiresAt: c.expiresAt ?? null, revokedAt: c.revokedAt ?? null },
              }
            : { state: 'failed' },
        );
      })
      .catch(() => alive && setLoaded({ state: 'failed' }));
    return () => {
      alive = false;
    };
  }, [path]);

  const send = async (body: { expiresInDays?: number | null; revoked?: boolean }) => {
    newAction();
    setBusy(true);
    setSaid('');
    setFailed(false);
    try {
      const res = await fetch(path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        setSaid('That did not save. Try again.');
        setFailed(true);
        return;
      }
      const c = (await res.json()) as Control & { expired?: boolean };
      setLoaded({
        state: 'ready',
        control: { expiresAt: c.expiresAt ?? null, revokedAt: c.revokedAt ?? null },
      });
      // Clearing the revocation of a link whose expiry has passed leaves it closed: say so.
      const stillExpired =
        c.expired ?? (c.expiresAt != null && Date.parse(c.expiresAt) <= Date.now());
      setSaid(
        body.revoked === true
          ? 'Link revoked'
          : body.revoked === false
            ? stillExpired
              ? 'Revocation cleared, but the link has expired. Set a new expiry to reopen it.'
              : 'Link restored'
            : 'Saved',
      );
    } catch {
      setSaid('That did not save. Try again.');
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  const control = loaded.state === 'ready' ? loaded.control : null;
  const revoked = control?.revokedAt != null;
  const read = loaded.state !== 'loading';
  useEffect(() => {
    if (read) onRevoked?.(revoked);
  }, [onRevoked, read, revoked]);
  const locked = busy || loaded.state !== 'ready';
  const expired = control?.expiresAt != null && Date.parse(control.expiresAt) <= Date.now();

  const shown =
    loaded.state === 'loading'
      ? 'Loading…'
      : loaded.state === 'failed'
        ? 'Unavailable'
        : control?.expiresAt
          ? `${expired ? 'expired on' : 'on'} ${dateTimeZoned(control.expiresAt, timeZone)}`
          : 'never';

  // What the last change here did goes when the reader acts elsewhere on the page.
  useEffect(
    () =>
      onNewAction(() => {
        setSaid('');
        setFailed(false);
      }),
    [],
  );

  // A revoked link says so as its state, so the disabled select is not left unexplained.
  const status =
    loaded.state === 'failed'
      ? "This link's settings could not be read. Reload the page."
      : said || (revoked ? 'This link is revoked, so it does not open.' : '');

  return (
    <span className={styles.controls} data-v2-share-controls="">
      <label className={styles.expiry}>
        {EXPIRY_LABEL}
        <select
          className={styles.select}
          aria-label={EXPIRY_LABEL}
          disabled={locked || revoked}
          value=""
          onChange={(e) => {
            const v = e.target.value;
            if (v === '') return;
            void send({ expiresInDays: v === 'never' ? null : Number(v) });
          }}
        >
          <option value="">{shown}</option>
          {CHOICES.map((d) => (
            <option key={d} value={d}>
              in {d} {d === 1 ? 'day' : 'days'}
            </option>
          ))}
          <option value="never">never</option>
        </select>
      </label>
      {revoked ? (
        <Button
          variant="quiet"
          size="sm"
          disabled={locked}
          onClick={() => void send({ revoked: false })}
        >
          Restore link
        </Button>
      ) : confirming ? (
        // One accidental click must not cut off a shared link: revoking asks once more, inline.
        <>
          <Button
            variant="quiet"
            size="sm"
            disabled={locked}
            onClick={() => {
              setConfirming(false);
              void send({ revoked: true });
            }}
          >
            Confirm revoke
          </Button>
          <Button variant="quiet" size="sm" disabled={busy} onClick={() => setConfirming(false)}>
            Cancel
          </Button>
        </>
      ) : (
        <Button variant="quiet" size="sm" disabled={locked} onClick={() => setConfirming(true)}>
          Revoke link
        </Button>
      )}
      <span
        role="status"
        className={
          failed || loaded.state === 'failed' ? `${styles.status} ${styles.error}` : styles.status
        }
      >
        {status}
      </span>
    </span>
  );
}
