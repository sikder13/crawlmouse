'use client';

import { useEffect, useRef, useState } from 'react';
import { TIMELINE_COPY } from '../../../../lib/v2/copy/timeline';
import type { ManualLookSeen } from '../../../../lib/v2/view/timeline-screen';
import { newAction } from '../../../../lib/v2/last-action';
import { Button } from '../../Button';
import { useRefresh } from '../../../../lib/use-refresh';
import { useLive } from '../account/LiveActions';
import styles from './TimelineScreen.module.css';

const COPY = TIMELINE_COPY.manual;

/**
 * How long to wait before each further refresh while the site's watched pages are being read: about
 * five seconds apart while a look usually ends, then further apart. With the refresh made when the look
 * starts that is twenty at most, the last after the job has stopped waiting for the pages
 * (`PAGES_POLLS_S` in inngest/looks.ts).
 */
export const REFRESH_AFTER_S: readonly number[] = [
  3, 4, 5, 5, 5, 5, 5, 5, 5, 8, 10, 10, 15, 15, 30, 30, 30, 30, 65,
];

/** The longest a look is followed, however long the page takes to be read again. */
export const FOLLOW_MAX_MS = 5 * 60_000;

/** The sentence for an answer that started nothing: the route's own, else one for its status. */
function refusal(status: number, message: unknown): string {
  if (typeof message === 'string' && message !== '') return message;
  if (status === 401) return COPY.signedOut;
  if (status === 404) return COPY.notFound;
  return COPY.noAnswer;
}

/**
 * "Check now" on the Timeline (issue #696). A press posts once to the site's manual-look route, with
 * no body, then has the page read again; `looks` is what the page last read of the site's recent
 * manual looks, and says whether this one has ended. A preview draws the button and it does nothing.
 */
export function ManualLookButton({
  siteId,
  looks,
}: {
  siteId: string;
  looks: readonly ManualLookSeen[];
}) {
  const live = useLive();
  const [refreshing, refresh] = useRefresh();
  /** Set on the press itself: a second click can come before the button is drawn disabled. */
  const pressed = useRef(false);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState('');
  /** The look started here that has not been seen to end, and the refreshes made for it. */
  const [following, setFollowing] = useState<{ lookId: string; refreshes: number } | null>(null);

  const end = (sentence: string) => {
    pressed.current = false;
    setBusy(false);
    setFollowing(null);
    setSaid(sentence);
  };
  const refreshFor = (lookId: string, refreshes: number) => {
    setFollowing({ lookId, refreshes });
    refresh();
  };

  useEffect(() => {
    if (following === null || refreshing) return;
    const { lookId, refreshes } = following;
    const state = looks.find((l) => l.id === lookId)?.state;
    if (state !== 'reading') return end(state ? COPY.ended[state] : COPY.notSeen);
    const wait = REFRESH_AFTER_S[refreshes - 1];
    if (wait === undefined) return end(COPY.stillReading);
    setSaid(COPY.reading);
    const timer = setTimeout(() => refreshFor(lookId, refreshes + 1), wait * 1000);
    return () => clearTimeout(timer);
    // `end` and `refreshFor` only set state; `looks` is a new list on every read of the page.
  }, [following, refreshing, looks]);

  const followed = following?.lookId ?? null;
  useEffect(() => {
    if (followed === null) return;
    const timer = setTimeout(() => end(COPY.stillReading), FOLLOW_MAX_MS);
    return () => clearTimeout(timer);
  }, [followed]);

  const press = async () => {
    if (!live || pressed.current) return;
    pressed.current = true;
    newAction();
    setBusy(true);
    setSaid(COPY.checking);
    try {
      const res = await fetch(`/api/sites/${encodeURIComponent(siteId)}/manual-look`, {
        method: 'POST',
        headers: { accept: 'application/json' },
      });
      const answer = (await res.json().catch(() => null)) as {
        started?: unknown;
        lookId?: unknown;
        message?: unknown;
      } | null;
      if (res.ok && answer?.started === true && typeof answer.lookId === 'string') {
        refreshFor(answer.lookId, 1);
      } else {
        end(refusal(res.status, answer?.message));
      }
    } catch {
      end(COPY.noAnswer);
    }
  };

  return <ManualLookControl busy={busy} said={said} onPress={press} />;
}

/**
 * The control as drawn. Its status line is in the page while empty, so a screen reader announces what
 * is put into it.
 */
export function ManualLookControl({
  busy = false,
  said = '',
  onPress,
}: {
  busy?: boolean;
  said?: string;
  onPress?: () => void;
}) {
  return (
    <div className={styles.check} data-v2-manual-look="">
      <Button onClick={onPress} disabled={busy} busy={busy}>
        {busy ? COPY.busy : TIMELINE_COPY.status.checkNow}
      </Button>
      <p role="status" className={styles.said}>
        {said}
      </p>
    </div>
  );
}
