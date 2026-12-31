'use client';

import { useRouter } from 'next/navigation';
import { useRef, useState, useTransition } from 'react';
import { KEPT_WEBHOOK_COPY as COPY, refusalLine } from '../../../../lib/v2/copy/integrations';
import type { KeptWebhookView } from '../../../../lib/v2/view/integrations';
import { Button } from '../../Button';
import { Card } from '../../Card';
import { Heading } from '../../Heading';
import { VisuallyHidden } from '../../VisuallyHidden';
import { useLive } from '../account/LiveActions';
import styles from './IntegrationsScreen.module.css';
import { ask, Confirm, NOTHING_SAID, SaidLine, WEBHOOK_ROUTE, type Said } from './tool-parts';

/**
 * A webhook that a Free account kept from its paid plan: where it is, and its removal, the one thing
 * the route lets Free do with it. A preview draws the button and it does nothing.
 */
export function KeptWebhookCard({ data }: { data: KeptWebhookView }) {
  return useLive() ? <LiveCard data={data} /> : <KeptCard data={data} refreshing={false} />;
}

/** Has the page read again after the removal, which takes the card away. */
function LiveCard({ data }: { data: KeptWebhookView }) {
  const router = useRouter();
  const [refreshing, start] = useTransition();
  return (
    <KeptCard data={data} refreshing={refreshing} onRemoved={() => start(() => router.refresh())} />
  );
}

function KeptCard({
  data,
  refreshing,
  onRemoved,
}: {
  data: KeptWebhookView;
  refreshing: boolean;
  onRemoved?: () => void;
}) {
  /** Set on the press itself: a second one can come before the button is drawn disabled. */
  const sending = useRef(false);
  const [removing, setRemoving] = useState(false);
  const [asking, setAsking] = useState(false);
  const [said, setSaid] = useState<Said>(NOTHING_SAID);
  const busy = removing || refreshing;

  const remove = async () => {
    if (!onRemoved || sending.current) return;
    sending.current = true;
    setRemoving(true);
    setSaid(NOTHING_SAID);
    const answer = await ask(WEBHOOK_ROUTE, 'DELETE');
    if (answer?.ok && answer.body) {
      setSaid({ text: COPY.removed, bad: false });
      onRemoved();
    } else {
      setSaid({ text: refusalLine(answer?.body?.code), bad: true });
    }
    setAsking(false);
    setRemoving(false);
    sending.current = false;
  };

  return (
    <Card as="section" className={styles.panel} data-v2-integration="kept-webhook">
      <div>
        <Heading level={2} size="s" className={styles.h2}>
          {COPY.title}
        </Heading>
        <div className={`${styles.sub} ${styles.measure}`}>{data.body}</div>
      </div>
      {asking ? (
        <Confirm
          {...COPY.confirm}
          busy={busy}
          onYes={() => void remove()}
          onNo={() => setAsking(false)}
        />
      ) : (
        <div className={styles.controls}>
          <Button onClick={() => onRemoved && setAsking(true)} disabled={busy}>
            {COPY.remove}
            <VisuallyHidden>{` ${COPY.removeContext}`}</VisuallyHidden>
          </Button>
        </div>
      )}
      <SaidLine said={said} />
    </Card>
  );
}
