'use client';

import { useRef, useState } from 'react';
import { DEPLOY_HOOKS_COPY as COPY, refusalLine } from '../../../../lib/v2/copy/integrations';
import type { DeployHookRow, DeployHooksView } from '../../../../lib/v2/view/integrations';
import { Button } from '../../Button';
import { Card } from '../../Card';
import { Heading } from '../../Heading';
import { StatusPill } from '../../StatusPill';
import { useRefresh } from '../../../../lib/use-refresh';
import { VisuallyHidden } from '../../VisuallyHidden';
import { useLive } from '../account/LiveActions';
import board from '../agency/BoardTable.module.css';
import { StackedTable } from '../agency/StackedTable';
import styles from './IntegrationsScreen.module.css';
import { ask, Confirm, NOTHING_SAID, SaidLine, ShownOnce, useOnce, type Said } from './tool-parts';

/** The addresses shown now, by site id: each was in the answer that created or replaced it. */
type Shown = Readonly<Record<string, string>>;

interface Props {
  data: DeployHooksView;
  /** A preview's address, as just created. A live page has none to give. */
  shown?: Shown;
}

/**
 * Each site's deploy hook (issue #767): create its private address, replace it, delete it. A preview
 * draws the controls and they do nothing.
 */
export function DeployHooksTable(props: Props) {
  return useLive() ? <LiveHooks {...props} /> : <Hooks {...props} refreshing={false} />;
}

/** Has the page read again after each change, so the rows shown are the database's. */
function LiveHooks(props: Props) {
  const [refreshing, refresh] = useRefresh();
  return <Hooks {...props} refreshing={refreshing} onChanged={refresh} />;
}

const NONE: Shown = {};
const without = (shown: Shown, siteId: string): Shown =>
  Object.fromEntries(Object.entries(shown).filter(([id]) => id !== siteId));

const VERBS = { create: 'POST', rotate: 'PUT', remove: 'DELETE' } as const;
type Doing = keyof typeof VERBS;

/** Each press sends one request; none where `onChanged` is missing. */
function Hooks({
  data,
  shown: given = NONE,
  refreshing,
  onChanged,
}: Props & { refreshing: boolean; onChanged?: () => void }) {
  /** Set on the press itself: a second one can come before the buttons are drawn disabled. */
  const sending = useRef(false);
  const [doing, setDoing] = useState<{ siteId: string; what: Doing } | null>(null);
  const [asking, setAsking] = useState<{ siteId: string; what: 'rotate' | 'remove' } | null>(null);
  /** `about` is the site whose address it speaks of as shown: it goes when that address is hidden. */
  const [said, setSaid] = useState<Said & { about?: string }>(NOTHING_SAID);
  const [shown, setShown] = useOnce<Shown>(given, NONE);
  const saidNow = said.about !== undefined && !(said.about in shown) ? NOTHING_SAID : said;
  const busy = doing !== null || refreshing;

  const send = async (row: DeployHookRow, what: Doing) => {
    if (!onChanged || sending.current) return;
    sending.current = true;
    setDoing({ siteId: row.siteId, what });
    setSaid(NOTHING_SAID);
    const answer = await ask(
      `/api/sites/${encodeURIComponent(row.siteId)}/deploy-hook`,
      VERBS[what],
    );
    const address = answer?.body?.address;
    const done = answer?.ok === true && (what === 'remove' || typeof address === 'string');
    if (done) {
      setShown((now) =>
        typeof address === 'string' ? { ...now, [row.siteId]: address } : without(now, row.siteId),
      );
      const line = {
        create: COPY.said.created,
        rotate: COPY.said.rotated,
        remove: COPY.said.removed,
      };
      setSaid({
        text: line[what](row.host),
        bad: false,
        ...(what === 'remove' ? {} : { about: row.siteId }),
      });
      onChanged();
    } else {
      setSaid({ text: refusalLine(answer?.body?.code), bad: true });
    }
    setAsking(null);
    setDoing(null);
    sending.current = false;
  };

  const address = (row: DeployHookRow) => {
    const now = shown[row.siteId];
    const context = <VisuallyHidden>{` ${COPY.context(row.host)}`}</VisuallyHidden>;
    if (row.masked === null && now === undefined) {
      const creating = doing?.siteId === row.siteId;
      return (
        <Button onClick={() => void send(row, 'create')} disabled={busy} busy={creating}>
          {creating ? COPY.creating : COPY.create}
          <VisuallyHidden>{` ${COPY.createContext(row.host)}`}</VisuallyHidden>
        </Button>
      );
    }
    return (
      <div className={styles.address}>
        {now === undefined ? (
          <span className={styles.masked}>{row.masked}</span>
        ) : (
          <ShownOnce
            value={now}
            what={`${COPY.shown.what} of ${row.host}`}
            note={COPY.shown.note}
            onDone={() => {
              setShown((s) => without(s, row.siteId));
              // The address may have been called since it was shown.
              onChanged?.();
            }}
          />
        )}
        {row.label ? <span className={styles.note}>{row.label}</span> : null}
        {asking?.siteId === row.siteId ? (
          <Confirm
            key={asking.what}
            {...(asking.what === 'rotate' ? COPY.confirmRotate : COPY.confirmRemove)}
            busy={busy}
            onYes={() => void send(row, asking.what)}
            onNo={() => setAsking(null)}
          />
        ) : (
          <div className={styles.controls}>
            {data.mayCreate ? (
              <Button
                onClick={() => onChanged && setAsking({ siteId: row.siteId, what: 'rotate' })}
                disabled={busy}
              >
                {COPY.rotate}
                {context}
              </Button>
            ) : null}
            <Button
              variant="quiet"
              onClick={() => onChanged && setAsking({ siteId: row.siteId, what: 'remove' })}
              disabled={busy}
            >
              {COPY.remove}
              {context}
            </Button>
          </div>
        )}
      </div>
    );
  };

  const C = COPY.columns;
  return (
    <Card as="section" className={styles.panel} data-v2-integration="deploy-hook">
      <div className={styles.head}>
        <div>
          <Heading level={2} size="s" className={styles.h2}>
            {COPY.title}
          </Heading>
          <div className={`${styles.sub} ${styles.measure}`}>
            {data.rows.length ? data.body : COPY.empty}
          </div>
        </div>
        {data.rows.length ? (
          <div className={styles.state}>
            <StatusPill state="neutral">{data.count}</StatusPill>
          </div>
        ) : null}
      </div>
      <SaidLine said={saidNow} />
      {data.rows.length ? (
        <div className={styles.hooks}>
          <StackedTable
            label={COPY.title}
            columns={[{ header: C.site }, { header: C.address }, { header: C.last }]}
            rows={data.rows.map((row) => ({
              key: row.siteId,
              cells: [
                <span key="h" className={`${board.host} ${board.keep}`}>
                  {row.host}
                </span>,
                address(row),
                <span key="l" className={row.called ? styles.lastCall : styles.never}>
                  {row.lastCall}
                </span>,
              ],
            }))}
          />
        </div>
      ) : null}
    </Card>
  );
}
