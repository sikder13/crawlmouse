'use client';

import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { PRODUCT_COPY as COPY } from '../../../../lib/v2/copy/product';
import { count } from '../../../../lib/v2/words';
import type { HeroKey, HeroState } from '../../../../lib/v2/view/product';
import { c } from './classes';

/** One dot for every ten words, as the approved design's key says. */
const WORDS_PER_DOT = 10;

/** A skeleton line's widths: fixed, so the server and the browser draw the same page. */
const lines = (n: number, widths?: readonly number[]) =>
  Array.from({ length: n }, (_, i) => (
    <span
      key={i}
      className={c('sk')}
      style={{ width: `${widths ? widths[i % widths.length] : 96 - ((i * 17) % 30)}%` }}
    />
  ));

const TILES = ['Tents', 'Sleep', 'Sale', 'Gift cards'];

/** The browser render the left pane draws: a sketch of the page, not its text. */
function Render({ page }: { page: HeroState['page'] }) {
  if (page === 'product')
    return (
      <>
        <div className={c('rp')}>
          <div className={c('img')} />
          <div>
            <div className={c('crumb')}>Tents</div>
            <div className={c('ph')}>Ridge 2P Tent</div>
            <div className={c('price tn')}>$329</div>
            <p>Two-person, three-season backpacking tent.</p>
            {lines(5)}
            {/* A blank button: at the pane's smaller heights it falls below the crop. */}
            <div className={c('btnmock')} />
          </div>
        </div>
        <div className={c('rp2')}>{lines(7)}</div>
      </>
    );
  if (page === 'home')
    return (
      <div className={c('rh')}>
        <div className={c('navm')}>
          {TILES.map((t) => (
            <span key={t}>{t}</span>
          ))}
        </div>
        <div className={c('ban')} />
        <div className={c('ph')}>Example Outfitter</div>
        {lines(3)}
        <div className={c('tiles')}>
          {/* Below the crop at every width, so drawn as shapes, not words. */}
          {TILES.map((t) => (
            <div key={t}>
              <i />
              <span className={c('sk')} />
            </div>
          ))}
        </div>
        {lines(4)}
      </div>
    );
  return (
    <div className={c('rb')}>
      <div className={c('crumb')}>Blog</div>
      <div className={c('ph')}>Winter camping</div>
      <div className={c('by')} />
      {lines(6)}
      <div className={c('ban sm')} />
      {lines(8)}
    </div>
  );
}

const reducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * A figure that counts from the figure shown before it to its own when its state is chosen. The
 * server renders the final figure, so the page reads right before any script runs, and under
 * reduced motion it never moves.
 */
function Count({ to, from, run }: { to: number; from: number; run: boolean }) {
  const [shown, setShown] = useState(to);
  useEffect(() => {
    if (!run || from === to || reducedMotion()) {
      setShown(to);
      return;
    }
    const t0 = performance.now();
    let frame = 0;
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / 420);
      setShown(Math.round(from + (to - from) * (1 - Math.pow(1 - k, 3))));
      if (k < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [run, from, to]);
  return <>{count(shown)}</>;
}

function Dots({ total, lit, tone }: { total: number; lit: number; tone: string }) {
  return (
    <div className={c('dd')}>
      {Array.from({ length: total }, (_, i) => (
        <i key={i} className={i < lit ? c(`on ${tone}`) : undefined} />
      ))}
    </div>
  );
}

/**
 * The hero's evidence: one tab per crawler state, and the window that shows what a browser renders
 * beside what that crawler received. The tabs follow the ARIA tabs pattern: one tab in the tab
 * order, the arrow keys move between them and choose, Home and End jump to the ends. All four
 * windows are drawn in one grid cell (`.stack`), so choosing a state moves nothing on the page.
 */
export function EvidenceSwitch({
  states,
  initial,
  nojsMark,
}: {
  states: readonly HeroState[];
  initial: HeroKey;
  /** "Coming soon" beside the browser's count while the switch marks `nojs`; null otherwise. */
  nojsMark: string | null;
}) {
  const id = useId();
  const [current, setCurrent] = useState<HeroKey>(initial);
  const [previous, setPrevious] = useState<HeroState | null>(null);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);

  const choose = (key: HeroKey) => {
    if (key === current) return;
    setPrevious(states.find((st) => st.key === current) ?? null);
    setCurrent(key);
  };

  const onKey = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const n = states.length;
    const to =
      e.key === 'ArrowRight' || e.key === 'ArrowDown'
        ? (i + 1) % n
        : e.key === 'ArrowLeft' || e.key === 'ArrowUp'
          ? (i - 1 + n) % n
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? n - 1
              : null;
    if (to === null) return;
    e.preventDefault();
    tabs.current[to]?.focus();
    choose(states[to]!.key);
  };

  return (
    <div className={c('ev')}>
      <div className={c('ev-sw')} role="tablist" aria-label={COPY.hero.tablist}>
        {states.map((st, i) => {
          const on = st.key === current;
          return (
            <button
              key={st.key}
              ref={(el) => {
                tabs.current[i] = el;
              }}
              type="button"
              role="tab"
              id={`${id}-tab-${st.key}`}
              aria-controls={`${id}-panel-${st.key}`}
              aria-selected={on}
              tabIndex={on ? 0 : -1}
              className={on ? c('on') : undefined}
              onClick={() => choose(st.key)}
              onKeyDown={(e) => onKey(e, i)}
            >
              <span className={c(`pill ${st.tone}`)}>{st.tab}</span>
              <b>{st.ua}</b>
              <span className={c('tp')}>{st.target}</span>
            </button>
          );
        })}
      </div>
      <div className={c('stack')}>
        {states.map((st) => {
          const on = st.key === current;
          const total = Math.round(st.rendered / WORDS_PER_DOT);
          return (
            <div
              key={st.key}
              role="tabpanel"
              id={`${id}-panel-${st.key}`}
              aria-labelledby={`${id}-tab-${st.key}`}
              data-s={st.key}
              data-off={on ? undefined : ''}
              className={c('ev-win')}
            >
              <div className={c('ev-url')}>
                <span className={c('lock')} aria-hidden="true" />
                <span className={c('u tn')}>{st.url}</span>
                <span className={c('ev-when tn')}>{st.when}</span>
              </div>
              <div className={c('ev-cols')}>
                <div className={c('ev-c')}>
                  <div className={c('ev-h')}>
                    <span className={c('k2')}>
                      {COPY.hero.browser}
                      {nojsMark ? (
                        <>
                          {' '}
                          <span className={c('coming')}>{nojsMark}</span>
                        </>
                      ) : null}
                    </span>
                    <span className={c('ev-n')}>
                      <b className={c('tn')}>
                        <Count to={st.rendered} from={previous?.rendered ?? st.rendered} run={on} />
                      </b>
                      <span>{COPY.hero.words}</span>
                    </span>
                  </div>
                  <div className={c('ev-render')} aria-hidden="true">
                    <Render page={st.page} />
                    <div className={c('ev-fade')} />
                  </div>
                </div>
                <div className={c('ev-c ev-c2')}>
                  <div className={c('ev-h')}>
                    <span className={c('k2')}>{COPY.hero.received(st.ua)}</span>
                    <span className={c('ev-n')}>
                      <b className={c(`tn ${st.tone}`)}>
                        <Count to={st.got} from={previous?.got ?? st.got} run={on} />
                      </b>
                      <span>{COPY.hero.words}</span>
                    </span>
                  </div>
                  <pre className={c('ev-raw')}>
                    {st.raw ? (
                      st.raw.map((l, i) => (
                        <span key={i} className={l.hot ? c('hl') : undefined}>
                          {l.text}
                          {i < st.raw!.length - 1 ? '\n' : ''}
                        </span>
                      ))
                    ) : (
                      <span className={c('cm')}>{st.rawNote}</span>
                    )}
                  </pre>
                  <div className={c('ev-sent')}>{st.sent}</div>
                </div>
              </div>
              <div className={c('ev-dots')} aria-hidden="true">
                <div className={c('dr')}>
                  <span className={c('k2')}>{COPY.hero.dotsBrowser}</span>
                  <Dots total={total} lit={total} tone="b" />
                </div>
                <div className={c('dr')}>
                  <span className={c('k2')}>{st.ua}</span>
                  <Dots total={total} lit={Math.round(st.got / WORDS_PER_DOT)} tone={st.tone} />
                </div>
                <div className={c('dkey')}>{COPY.hero.dotKey}</div>
              </div>
              <div className={c('ev-cause')}>
                <span className={c(`pill ${st.tone}`)}>{st.tab}</span>
                <p>{st.cause}</p>
                {st.fix ? (
                  <a className={c('ev-fix')} href="#fix">
                    {st.fix}
                  </a>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
