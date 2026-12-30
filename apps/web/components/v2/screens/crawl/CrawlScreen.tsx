'use client';

import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type RefObject,
} from 'react';
import { Button } from '../../Button';
import { Grade } from '../../Grade';
import { Heading } from '../../Heading';
import { HeaderSlot } from '../../HeaderSlot';
import { PageShell } from '../../PageShell';
import { CLOSED_FOOTER_GATES } from '../../footer-links';
import { RunMap } from '../../map/RunMap';
import type { Point } from '../../../../lib/v2/map-layout';
import { ANONYMOUS_EXPIRY_HOURS } from '../../../../lib/v2/pipeline/anonymous-expiry';
import type { Playable } from '../../../../lib/v2/player';
import type { CrawlState } from '../../../../lib/v2/progress';
import { FREE_AUDIT_CRUMB, crawlFrame, type CrawlContext } from '../../../../lib/v2/view/crawl';
import {
  KEY_WORDS,
  count,
  runClock,
  runEarly,
  runKey,
  runSteps,
  runTick,
  runWords,
  type EarlyWords,
  type KeyItem,
} from '../../../../lib/v2/view/running';
import { CANCEL, CancelControl } from './CancelControl';
import { EmailAsk, type SendEmail } from './EmailAsk';
import { MotionGateProvider } from './motion-context';
import { usePlayback } from './usePlayback';
import layout from '../../layout.module.css';
import styles from './CrawlScreen.module.css';

export interface CrawlScreenProps {
  recording: Playable;
  context: CrawlContext;
  /** Where the replay starts, in milliseconds since the check started. */
  startAt: number;
  autoplay: boolean;
  /** The map at `startAt`, laid out on the server. The running map lays itself out (RunMap). */
  initialMap: Record<string, Point>;
  /** The grade cards' sentences, written when grading lands. */
  gradeSummaries: [string, string];
  resultHref: string;
}

/**
 * The running check (Running 3, note 031): the stream's state drives every element. The words say
 * where the check is, the map draws every page it knows of as it learns of it, the counts and the
 * clock count real events, and at the end the grades arrive over the dimmed map. Then nothing moves.
 */
export function CrawlScreen(props: CrawlScreenProps) {
  return (
    <MotionGateProvider>
      <Crawl {...props} />
    </MotionGateProvider>
  );
}

function Crawl({ recording, startAt, autoplay, ...rest }: CrawlScreenProps) {
  const { state, playing } = usePlayback(recording, startAt, autoplay);
  return <CrawlBody state={state} playing={playing} {...rest} />;
}

/** A real check's stream as the screen reads it: the state so far, and a way to hear it change. */
export interface LiveSource {
  subscribe(listener: () => void): () => void;
  getState(): CrawlState;
}

/** What the screen of a real check can do and say that a replay cannot. */
export interface LiveControls {
  onCancel(): void;
  cancelling: boolean;
  sendEmail: SendEmail;
  /** What the email ask says the address is used for. */
  emailDoes: string;
  /** Sentences about the stream and the map (view/crawl.ts, `liveNotices`); none when all is well. */
  notices: readonly string[];
  /**
   * One sentence a job, from the check's stored progress, the crawl's count from the state drawn
   * above (view/jobs.ts; owner rule R2); none when it has none.
   */
  jobs?: readonly string[];
  /** Where "How the grade is worked out" leads; GRADE_HELP when not given. */
  gradeHref?: string;
  /** When the check started, from its row: the credit line under the map names it. */
  startedAt?: string | null;
  /** A queued big audit's place in line; null or absent when it is in none. */
  place?: number | null;
  /** The server knows the reader is signed in; otherwise the header reads the session cookie. */
  signedIn?: boolean;
}

export interface LiveCrawlScreenProps {
  source: LiveSource;
  context: CrawlContext;
  /** Where the page shows the check once it has ended. */
  resultHref: string;
  live: LiveControls;
  /**
   * What is read between the counts and the map (the first results, S-643). With it the heading and
   * the counts are a band above it, not laid over the map; without it the screen is as it was.
   */
  between?: ReactNode;
}

/**
 * The screen of a real check: the same elements as the replay, driven by the stream's state. It has
 * no recording and no grade sentences: the stream carries none.
 */
export function LiveCrawlScreen({
  source,
  context,
  resultHref,
  live,
  between,
}: LiveCrawlScreenProps) {
  const state = useSyncExternalStore(source.subscribe, source.getState, source.getState);
  return (
    <MotionGateProvider>
      <CrawlBody
        state={state}
        playing={state.ended === null}
        context={context}
        gradeSummaries={NO_SUMMARIES}
        resultHref={resultHref}
        live={live}
        between={between}
      />
    </MotionGateProvider>
  );
}

const NO_SUMMARIES: [string, string] = ['', ''];

/** The help page that says how the grade is worked out. */
export const GRADE_HELP = '/help/how-grades-are-calculated';

const SEE_RESULT = 'See the result';

/** "1 hour", "24 hours": takes a number, so the words follow the constant whatever it holds. */
const hours = (n: number): string => `${n} ${n === 1 ? 'hour' : 'hours'}`;

/** What happens to the result of a check left without an email: the product's rule, not a guess. */
export const LEAVE_WORDS = `The audit keeps running. This page’s address is the result’s address: copy it to come back. Without an email, the result can be read for ${hours(ANONYMOUS_EXPIRY_HOURS)} after the audit was requested.`;

export const WATCHING_WORDS =
  'Each dot is a page of the site. It appears, hollow, when we find the first link to it, drawn beside the page that link is on, and fills in when we read it. The counts are every page read and every distinct internal link found so far.';

/** The map's name for a screen reader. */
const MAP_LABEL = 'Map of the site’s pages and the first link found to each';

type CrawlBodyProps = Pick<CrawlScreenProps, 'context' | 'gradeSummaries' | 'resultHref'> & {
  state: CrawlState;
  playing: boolean;
  live?: LiveControls;
  between?: ReactNode;
};

function CrawlBody({
  state,
  playing,
  context,
  gradeSummaries,
  resultHref,
  live,
  between,
}: CrawlBodyProps) {
  const host = context.domain;
  const crumb = context.crumb ?? FREE_AUDIT_CRUMB;
  const frame = crawlFrame(state, context);
  const words = runWords(state, host, 'audit', live?.place ?? null);
  const steps = runSteps(state);
  const tick = runTick(state);
  const key = runKey(state);
  const ended = state.ended !== null;
  const h1Id = useId();
  // Whether focus was in the email ask: if the end replaces it, focus moves to what replaced it.
  const askHadFocus = useRef(false);
  const grid = useHeldCells(ended);
  const said = `${words.eyebrow}. ${words.line}`;
  // Over the map, or in a band of its own above `between`: one place or the other in the page's order.
  const heading = (
    <>
      <header className={between === undefined ? styles.cap : styles.stoppedCap}>
        <p className={styles.eye}>{words.eyebrow}</p>
        <Heading level={1} size="m" id={h1Id} className={styles.h1}>
          {words.heading}
        </Heading>
        <p className={styles.line}>{words.line}</p>
        {words.slow ? (
          <p className={styles.slow} data-v2-slow="">
            {words.slow}
          </p>
        ) : null}
        <p className={layout.srOnly} aria-live="polite" data-v2-sr-only="">
          {said}
        </p>
      </header>
      <dl
        className={
          between === undefined ? styles.counts : `${styles.counts} ${styles.stoppedCounts}`
        }
      >
        <div>
          <dt>Pages read</dt>
          <dd data-v2-count="pages">{count(state.pages_crawled)}</dd>
        </div>
        <div>
          <dt>Links found</dt>
          <dd data-v2-count="links">{count(state.links_found)}</dd>
        </div>
        <div>
          <dt>Time</dt>
          <dd data-v2-count="time">{runClock(state.elapsed_ms)}</dd>
        </div>
      </dl>
    </>
  );

  return (
    <PageShell
      header="app"
      // A client screen cannot read the server's flags: its footer shows each gated link as text,
      // the same on the server and in the browser.
      footerGates={CLOSED_FOOTER_GATES}
      // Settings: the route that draws this answers 404 without the flag /settings needs (HeaderSlot).
      actions={<HeaderSlot signedIn={live?.signedIn} settings />}
    >
      <main className={styles.main} data-v2-running="">
        <div className={styles.crumbBar}>
          <nav aria-label="Breadcrumb" className={styles.crumb}>
            <ol>
              <li>
                <a href={crumb.href}>{crumb.label}</a>
              </li>
              <li>
                <span aria-current="page" className={styles.crumbHost}>
                  {host}
                </span>
              </li>
            </ol>
          </nav>
          <div className={styles.crumbActions}>
            {/*
              Once it has ended there is nothing to cancel. The button keeps one width for both,
              so the bar does not reflow when it changes.
            */}
            {live && frame.cancellable ? (
              <CancelControl onCancel={live.onCancel} cancelling={live.cancelling}>
                <OneWidth shown={CANCEL} labels={[CANCEL, SEE_RESULT]} />
              </CancelControl>
            ) : (
              <Button variant="quiet" size="sm" href={frame.cancellable ? '#' : resultHref}>
                <OneWidth
                  shown={frame.cancellable ? CANCEL : SEE_RESULT}
                  labels={[CANCEL, SEE_RESULT]}
                />
              </Button>
            )}
          </div>
        </div>

        {live ? <Early words={runEarly(state)} /> : null}

        {between === undefined ? null : (
          <>
            <div className={`${styles.stopped} ${styles.band}`}>{heading}</div>
            {between}
          </>
        )}

        {/* Whether the replay is moving: tests wait on it, the reader sees nothing of it. */}
        <section
          className={[
            styles.stage,
            live ? styles.stageLive : null,
            between === undefined ? null : styles.stageUnder,
          ]
            .filter(Boolean)
            .join(' ')}
          aria-labelledby={h1Id}
          data-v2-replay={playing ? 'playing' : 'still'}
        >
          {/* The map's place is a box of its own, which RunMap fills: on RunMap's own element the two
              stylesheets' positions would tie, and the one loaded last would win. */}
          <div className={`${styles.map}${ended ? ` ${styles.dim}` : ''}`} data-v2-map-place="">
            <RunMap state={state} final={!playing || ended} label={MAP_LABEL} />
          </div>
          {between === undefined ? heading : null}
          <div className={styles.foot}>
            <p className={styles.tick} data-v2-tick="">
              {tick ? (
                <>
                  <span className={styles.tickKey}>Just read</span>{' '}
                  <span className={styles.tickPath}>{tick.path}</span>
                  <span className={styles.tickShort}>{shortPath(tick.path)}</span>{' '}
                  <span className={styles.tickMeta}>{tick.meta}</span>
                </>
              ) : null}
            </p>
            <div className={styles.footRow}>
              <MapKey items={key} />
              <p className={styles.credit}>
                <b>crawlmouse.com</b>
                <span aria-hidden="true">·</span>
                <span>{host}</span>
                {live?.startedAt ? (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{utcDateTime(live.startedAt)}</span>
                  </>
                ) : null}
              </p>
            </div>
          </div>
          {ended ? (
            <Ending
              state={state}
              grades={frame.grades}
              gradeSummaries={gradeSummaries}
              resultHref={resultHref}
              takesFocus={askHadFocus}
            />
          ) : null}
        </section>

        <div className={styles.pad}>
          {live ? (
            <div role="status" className={styles.notices} data-v2-live-notices="">
              {live.notices.map((notice) => (
                <p key={notice}>{notice}</p>
              ))}
            </div>
          ) : null}
          {live?.jobs?.length ? (
            <ul className={styles.notices} data-v2-jobs="">
              {live.jobs.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          ) : null}
          <ol className={styles.steps} aria-label="Steps">
            {steps.map((s) => (
              <li
                key={s.key}
                className={styles[s.state]}
                {...(s.state === 'now' ? { 'aria-current': 'step' as const } : {})}
              >
                <span className={styles.mark} aria-hidden="true" />
                <span className={styles.stepLabel} data-v2-label={s.label}>
                  <span>{s.label}</span>
                </span>
                <span className={layout.srOnly} data-v2-sr-only="">
                  {` (${s.state})`}
                </span>
              </li>
            ))}
          </ol>
          <div className={styles.grid} ref={grid}>
            {/* At the end the ask and the leave card go, each leaving an empty cell in its place,
                so the card after them keeps its column (it would jump to the first, a layout shift
                as the result lands, motion.spec). */}
            {ended ? (
              <>
                <div className={styles.cell} aria-hidden="true" data-v2-cell="0" />
                <div className={styles.cell} aria-hidden="true" data-v2-cell="1" />
              </>
            ) : (
              <>
                <section
                  className={styles.card}
                  onFocus={() => {
                    askHadFocus.current = true;
                  }}
                  onBlur={(e) => {
                    if (!e.currentTarget.contains(e.relatedTarget)) askHadFocus.current = false;
                  }}
                >
                  {live ? <EmailAsk send={live.sendEmail} does={live.emailDoes} /> : <EmailAsk />}
                </section>
                <Leave />
              </>
            )}
            <Watching gradeHref={live?.gradeHref ?? GRADE_HELP} />
          </div>
        </div>
        {/* The end, said once as it lands, or the end of a stream that stopped. */}
        <span role="status" className={layout.srOnly} data-v2-sr-only="" data-v2-announce="">
          {frame.announcement}
        </span>
      </main>
    </PageShell>
  );
}

/**
 * The first finding of a real check, over its map. The band holds its height with nothing in it, so
 * the finding arriving, and leaving at the end, moves nothing under it. On a phone an address longer
 * than the room held makes the band taller. The count beside the finding is outside the live region:
 * a screen reader hears each finding once, not every count.
 */
function Early({ words }: { words: EarlyWords | null }) {
  return (
    <div className={words ? styles.early : `${styles.early} ${styles.earlyEmpty}`} data-v2-early="">
      <p className={styles.earlyLine} aria-live="polite">
        {words ? (
          <>
            <span className={styles.earlyLabel}>{words.label}</span>{' '}
            <span className={styles.earlyText}>{words.text}</span>
          </>
        ) : null}
      </p>
      {words?.more ? <p className={styles.earlyMore}>{words.more}</p> : null}
    </div>
  );
}

/** "Sat 24 Oct 2026, 22:31 UTC": the same on the server and in the browser. */
function utcDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const day = new Intl.DateTimeFormat('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  })
    .format(d)
    .replace(',', '');
  return `${day}, ${d.toISOString().slice(11, 16)} UTC`;
}

/** The key: only what is on the map now (running.ts, runKey). */
/** Each item in its own cell, always; one not on the map now is left invisible in its cell. */
const KEY_CELLS: readonly KeyItem[] = ['read', 'found', 'linked', 'no_link', 'javascript', 'error'];

function MapKey({ items }: { items: readonly KeyItem[] }) {
  return (
    <ul className={styles.key} aria-label="Key" data-v2-key="">
      {KEY_CELLS.map((k) => (
        <li key={k} {...(items.includes(k) ? {} : { 'data-v2-off': '', 'aria-hidden': true })}>
          <KeyMark item={k} />
          {KEY_WORDS[k]}
        </li>
      ))}
    </ul>
  );
}

function KeyMark({ item }: { item: KeyItem }) {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" className={styles.keyMark}>
      {item === 'linked' || item === 'javascript' ? (
        <path d="M2 8h12" className={styles[`k_${item}`]} />
      ) : (
        <circle cx="8" cy="8" r={item === 'error' ? 4.5 : 3.5} className={styles[`k_${item}`]} />
      )}
      {item === 'error' ? <path d="M4.5 11.5l7-7" className={styles.k_errorCross} /> : null}
    </svg>
  );
}

/**
 * The end, over the dimmed map. A check that ended with grades shows them; the live stream sends
 * none, and the page is then read again for the result (LiveCrawl). The words name how it ended and
 * how many pages were read, nothing the stream does not carry.
 */
function Ending({
  state,
  grades,
  gradeSummaries,
  resultHref,
  takesFocus,
}: {
  state: CrawlState;
  grades: ReturnType<typeof crawlFrame>['grades'];
  gradeSummaries: [string, string];
  resultHref: string;
  takesFocus: RefObject<boolean>;
}) {
  const pages = `${count(state.pages_crawled)} ${state.pages_crawled === 1 ? 'page' : 'pages'}`;
  const failed = state.ended === 'failed';
  const said = failed
    ? `The audit stopped after ${pages}, so nothing was graded.`
    : state.ended === 'partial'
      ? `The audit stopped after ${pages}. The result says what that means and what to change.`
      : 'Every fix, largest effect first, and what each crawler received.';
  return (
    <div className={styles.ending} data-v2-ending={state.ended ?? ''}>
      <div className={grades && !failed ? styles.endGrid : `${styles.endGrid} ${styles.endOne}`}>
        {grades && !failed
          ? grades.map((g, i) => (
              <section key={g.label} className={styles.endCard} aria-label={g.label}>
                {g.withheld ? (
                  <Grade label={g.label} withheld>
                    {gradeSummaries[i]}
                  </Grade>
                ) : (
                  <Grade label={g.label} letter={g.letter!} score={g.score!} tone={g.tone}>
                    {gradeSummaries[i]}
                  </Grade>
                )}
              </section>
            ))
          : null}
        <div className={styles.endNext}>
          <TakesFocus when={takesFocus}>{said}</TakesFocus>
          {failed ? (
            <Button variant="primary" href="/">
              Start the audit
            </Button>
          ) : (
            <Button variant="primary" href={resultHref}>
              Open the result
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * While the check runs, the heights of the grid's first two cards (the ask and the leave card); as
 * it ends, each empty cell left in their place is held at its card's height, so nothing after them
 * moves as the result lands. The heights go in a stylesheet built in script and adopted by the
 * document, not on the cells: the ended screen's markup stays the frame the server draws for its end
 * (motion.spec), and a page opened at its end, which had no cards, holds its cells at no height.
 */
function useHeldCells(ended: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const heights = useRef<(number | null)[]>([null, null]);
  useEffect(() => {
    const el = ref.current;
    if (ended || !el || typeof ResizeObserver === 'undefined') return;
    const cards = [el.children[0], el.children[1]].filter((c): c is Element => !!c);
    const ro = new ResizeObserver((entries) => {
      for (const e of entries) {
        const i = cards.indexOf(e.target);
        if (i >= 0) heights.current[i] = e.borderBoxSize[0]?.blockSize ?? null;
      }
    });
    cards.forEach((c) => ro.observe(c));
    return () => ro.disconnect();
  }, [ended]);
  useLayoutEffect(() => {
    if (!ended || typeof CSSStyleSheet === 'undefined' || !('adoptedStyleSheets' in document))
      return;
    const rules = heights.current.flatMap((h, i) =>
      h == null ? [] : [`[data-v2-cell="${i}"] { height: ${h}px; }`],
    );
    if (rules.length === 0) return;
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(rules.join('\n'));
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    return () => {
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter((x) => x !== sheet);
    };
  }, [ended]);
  return ref;
}

/** On a phone the line keeps one line by showing the path's end, cut in the text, not by the box. */
const SHORT_PATH = 28;
function shortPath(path: string): string {
  // By code point, so the cut never lands between the halves of a surrogate pair.
  const chars = Array.from(path);
  if (chars.length <= SHORT_PATH) return path;
  return `…${chars.slice(1 - SHORT_PATH).join('')}`;
}

function Leave() {
  const [copied, setCopied] = useState(false);
  return (
    <section className={styles.card} aria-labelledby="v2-run-leave">
      <h2 id="v2-run-leave" className={styles.cardTitle}>
        If you leave this page
      </h2>
      <p className={styles.cardBody}>{LEAVE_WORDS}</p>
      <div>
        <Button
          size="sm"
          onClick={() => {
            void navigator.clipboard
              ?.writeText(window.location.href)
              .then(() => setCopied(true))
              .catch(() => {});
          }}
        >
          <span aria-live="polite">{copied ? 'Link copied' : 'Copy this page’s link'}</span>
        </Button>
      </div>
    </section>
  );
}

/** `gradeHref`: the page's own address for the help article, GRADE_HELP when it gives none. */
function Watching({ gradeHref }: { gradeHref: string }) {
  return (
    <section className={styles.card} aria-labelledby="v2-run-watching">
      <h2 id="v2-run-watching" className={styles.cardTitle}>
        What you are watching
      </h2>
      <p className={styles.cardBody}>{WATCHING_WORDS}</p>
      <a href={gradeHref} className={styles.link}>
        How the grade is worked out
      </a>
    </section>
  );
}

/**
 * `shown`, in a box as wide as the widest of `labels`: the others are laid out in the same place,
 * invisible and hidden from assistive technology, so changing the words moves nothing beside them.
 */
function OneWidth({ shown, labels }: { shown: string; labels: readonly string[] }) {
  return (
    <span className={styles.oneWidth}>
      {labels.map((label) =>
        label === shown ? (
          <span key={label}>{label}</span>
        ) : (
          <span key={label} className={styles.widthOnly} aria-hidden="true" data-v2-width-only="">
            {label}
          </span>
        ),
      )}
    </span>
  );
}

/** Text that takes focus as it mounts, if `when` is set then: where focus goes when its place is gone. */
function TakesFocus({ when, children }: { when: RefObject<boolean>; children: ReactNode }) {
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (when.current) ref.current?.focus();
    // Only on mount: it takes focus as it arrives, never later.
  }, []);
  return (
    <p ref={ref} tabIndex={-1} className={styles.focusTarget}>
      {children}
    </p>
  );
}
