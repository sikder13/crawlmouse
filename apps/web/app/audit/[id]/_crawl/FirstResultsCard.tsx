'use client';

import { Fragment, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  LiveCrawlScreen as RunningScreen,
  type LiveCrawlScreenProps,
} from '../../../../components/v2/screens/crawl/CrawlScreen';
import type { EmailOutcome } from '../../../../components/v2/screens/crawl/EmailAsk';
import { StatusPill } from '../../../../components/v2/StatusPill';
import { Table } from '../../../../components/v2/Table';
import { VERDICTS } from '../../../../components/v2/verdicts';
import {
  AI_CRAWLER_USES,
  auditLength,
  basisWords,
  firstResultsHeading,
  homepageWords,
  lengthWords,
  type FirstResults,
} from '../../../../lib/v2/first-results';
import type { CrawlState } from '../../../../lib/v2/progress';
import type { LiveSource } from './live-source';
import { TimedEmailPrompt } from './TimedEmailPrompt';
import styles from './FirstResults.module.css';

interface Props extends LiveCrawlScreenProps {
  source: LiveSource;
  /** Null with V2_RUNNING_FIRST_RESULTS off. `pagesTotal`: the pages found that the audit will read. */
  firstResults: { pagesTotal: number | null } | null;
}

/**
 * The running screen, with the first results over its map when the switch is on (S-643). With it off
 * this is the running screen and nothing else.
 */
export function LiveCrawlScreen({ firstResults, ...screen }: Props) {
  if (firstResults === null) return <RunningScreen {...screen} />;
  return <WithFirstResults {...screen} pagesTotal={firstResults.pagesTotal} />;
}

function WithFirstResults({
  source,
  live,
  pagesTotal,
  ...screen
}: Omit<Props, 'firstResults'> & { pagesTotal: number | null }) {
  const state = useSyncExternalStore(source.subscribe, source.getState, source.getState);
  const results = useSyncExternalStore(source.subscribe, source.firstResults, source.firstResults);
  const slot = useSlot();
  // The screen's own email ask stored an address: the reader is not asked a second time.
  const [asked, setAsked] = useState(false);
  const [prompted, setPrompted] = useState(false);

  // By the row's start where it is known: a new connection takes the stream's own clock back to 0.
  const byRow = live.startedAt ? Date.now() - Date.parse(live.startedAt) : 0;
  const length = auditLength(state, pagesTotal, Math.max(state.elapsed_ms, byRow));
  // Once shown the request stays, so an estimate that falls does not take away a half-typed address.
  // It waits while the reader is using the screen's own ask, whose place it takes.
  useEffect(() => {
    if (!slot || !length.long || prompted || asked) return;
    const own = slot.parentElement?.querySelector<HTMLInputElement>('input[name="email"]');
    if (own && (own.value !== '' || own === document.activeElement)) return;
    setPrompted(true);
  });

  const sendEmail = async (email: string): Promise<EmailOutcome> => {
    const outcome = await live.sendEmail(email);
    if (outcome === 'stored') setAsked(true);
    return outcome;
  };
  const running = state.ended === null;
  return (
    <>
      <RunningScreen {...screen} source={source} live={{ ...live, sendEmail }} />
      {slot && running
        ? createPortal(
            <>
              {results ? <FirstResultsCard results={results} state={state} /> : null}
              {prompted ? (
                <TimedEmailPrompt
                  lead={lengthWords(length)}
                  does={live.emailDoes.replace('that address', 'the address')}
                  send={live.sendEmail}
                />
              ) : null}
            </>,
            slot,
          )
        : null}
    </>
  );
}

/** A place of its own between the screen's first finding and its map, which the screen has no slot for. */
function useSlot(): HTMLElement | null {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useEffect(() => {
    const before = document.querySelector('[data-v2-running] > [data-v2-early]');
    if (!before) return;
    const el = document.createElement('div');
    el.className = styles.slot!;
    before.after(el);
    setSlot(el);
    return () => el.remove();
  }, []);
  return slot;
}

const COLUMNS = [
  { header: 'AI crawler', mono: true },
  { header: 'What it is for' },
  { header: 'Your robots.txt says' },
  { header: 'How it was seen' },
];

/** A cell with its column's name before it, which a phone's stacked row draws. */
const named = (column: number, cell: ReactNode) => (
  <Fragment key={column}>
    <span className={styles.cellName} aria-hidden="true">
      {COLUMNS[column]!.header}
    </span>
    {cell}
  </Fragment>
);

export function FirstResultsCard({ results, state }: { results: FirstResults; state: CrawlState }) {
  return (
    <section className={styles.card} aria-labelledby="v2-first-results" data-v2-first-results="">
      <div className={styles.head}>
        <h2 id="v2-first-results" className={styles.title}>
          {firstResultsHeading(results)}
        </h2>
        <p className={styles.from}>From robots.txt and your homepage</p>
      </div>
      <Table
        label="What your robots.txt says to each AI crawler"
        columns={COLUMNS}
        rowHeader
        roles
        className={styles.stacked}
        rows={results.crawlers.map(({ ua, blocked }) => {
          const said = VERDICTS[blocked ? 'disallowed_by_robots' : 'allowed'];
          return {
            key: ua,
            cells: [
              ua,
              named(1, AI_CRAWLER_USES[ua]),
              named(2, <StatusPill state={said.state}>{said.label}</StatusPill>),
              named(
                3,
                <span className={styles.evidence} data-v2-evidence="declared">
                  Declared
                </span>,
              ),
            ],
          };
        })}
      />
      <dl className={styles.facts}>
        <div>
          <dt>Homepage text without JavaScript</dt>
          <dd>{homepageWords(results)}</dd>
        </div>
        <div>
          <dt>What this is based on</dt>
          <dd>{basisWords(results, state)}</dd>
        </div>
        <div>
          <dt>What comes with the full audit</dt>
          <dd>Both grades, every page, and the fixes, ranked.</dd>
        </div>
      </dl>
    </section>
  );
}
