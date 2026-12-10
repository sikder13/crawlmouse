'use client';

import { memo, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { capMap } from '../../../lib/v2/map-cap';
import type { Point } from '../../../lib/v2/map-layout';
import { prefersReducedMotion } from '../../../lib/v2/motion';
import type { CrawlState } from '../../../lib/v2/progress';
import { runLayoutInput, runScene } from '../../../lib/v2/view/run-map';
import { useMapLayout } from './LiveMap';
import { RunPainter, type Colours } from './run-painter';
import styles from './RunMap.module.css';

/** In reduced motion the still map is painted at most this often: it fills in once a second. */
export const STILL_STEP_MS = 1000;
/** More new pages than this in one update are drawn settled: a reload or a reconnect, not a crawl. */
const BATCH_SETTLED = 40;
const NO_POSITIONS: Record<string, Point> = {};

const readColours = (el: Element): Colours => {
  const s = getComputedStyle(el);
  const v = (k: string, d: string) => s.getPropertyValue(k).trim() || d;
  return {
    edge: v('--v2-m2-edge', '#c9d4e4'),
    node: v('--v2-m2-node', '#5a6880'),
    hub: v('--v2-m2-hub', '#0e1a2f'),
    acc: v('--v2-m2-acc', '#f0602a'),
    js: v('--v2-m2-js', '#a86a00'),
    bad: v('--v2-m2-bad', '#b42335'),
    s1: v('--v2-m2-s1', '#ffffff'),
    fg2: v('--v2-m2-fg2', '#33425c'),
    glow: v('--v2-m2-glow', '26,99,201').replace(/\s+/g, ''),
    font: s.fontFamily || 'sans-serif',
  };
};

/**
 * The running check's map (Running 3, note 031): every page the check knows of, laid out by the
 * product's layout in its Worker and painted on canvas (run-painter.ts). It paints in every state
 * that has pages, at once: a page opened mid-check, a reload, a tab brought back and the finished
 * check each show the whole map so far, not a replay. With reduced motion nothing animates and
 * the map is painted at most once a second as pages arrive.
 *
 * `data-v2-drawn-nodes` on the canvas is the number of pages the last paint drew, counted as it
 * drew them (the glow is not counted), and `data-v2-midway` how many of them were drawn mid-motion,
 * for tests and for QA.
 */
export const RunMap = memo(function RunMap({
  state,
  final,
  label,
  className,
}: {
  state: Pick<CrawlState, 'nodes' | 'first_links' | 'fetches'>;
  /** The map has its last pages, or the check has ended: one cold layout, then nothing moves. */
  final: boolean;
  /** What the map shows, for a screen reader. */
  label: string;
  className?: string;
}) {
  const map = useMemo(
    () => runLayoutInput(state as CrawlState),
    [state.nodes, state.first_links, state.fetches],
  );
  const kept = useRef<ReadonlySet<string>>(new Set());
  const { shown } = useMemo(() => capMap(map.input, kept.current), [map]);
  useEffect(() => {
    kept.current = new Set(shown.map((n) => n.id));
  }, [shown]);
  const { positions, settling } = useMapLayout(shown, NO_POSITIONS, final, true, false);
  // The hook's first state has no positions (the server draws no layout for a canvas), so settled
  // also needs every page shown to have one.
  const laidOut = !settling && shown.every((n) => Object.hasOwn(positions, n.id));
  const settlingNow = useRef(!laidOut);
  settlingNow.current = !laidOut;
  const scene = useMemo(
    () => runScene({ ...map, input: shown }, positions),
    [map, shown, positions],
  );

  const wrap = useRef<HTMLDivElement>(null);
  const glow = useRef<HTMLSpanElement>(null);
  const edgesRef = useRef<HTMLCanvasElement>(null);
  const nodesRef = useRef<HTMLCanvasElement>(null);
  const painter = useRef<RunPainter | null>(null);
  const raf = useRef(0);
  const stillTimer = useRef<number | undefined>(undefined);
  const lastStill = useRef(-Infinity);
  const everPainted = useRef(false);

  const paintNow = () => {
    const p = painter.current;
    const c = nodesRef.current;
    if (!p || !c) return;
    const still = prefersReducedMotion();
    const now = performance.now();
    p.paint(now, still);
    // Each attribute is written only when it changes: a paint costs the DOM nothing otherwise
    // (perf.spec.ts counts writes inside the map).
    const set = (el: HTMLElement, key: string, value: string) => {
      if (el.dataset[key] !== value) el.dataset[key] = value;
    };
    set(c, 'v2DrawnNodes', String(p.painted));
    set(c, 'v2Midway', String(p.midway));
    // The soft pool of glow behind the home page (the file's atmosphere), where it is drawn.
    // Its box overhangs the map by a tenth on each side, so the home page sits 10% further in.
    const box = wrap.current;
    if (box && glow.current && p.home) {
      const hx = Math.round((p.home.x / (box.clientWidth || 1)) * 100);
      const hy = Math.round((p.home.y / (box.clientHeight || 1)) * 100);
      const pool = `radial-gradient(38% 46% at calc(${hx}% + 10%) calc(${hy}% + 10%), rgba(var(--v2-m2-glow), 0.09), transparent 70%)`;
      if (glow.current.dataset.v2At !== `${hx},${hy}`) {
        glow.current.dataset.v2At = `${hx},${hy}`;
        glow.current.style.backgroundImage = pool;
      }
    }
    // "settled" once the layout for these pages has landed and been painted with nothing in motion:
    // what a test waits for before it reads the map. A still paint (reduced motion) draws every page
    // at its place at once, so nothing is left in motion on the canvas; and no frame follows it that
    // could say so later.
    if (box) {
      const moving = !still && p.moving(now);
      set(box, 'v2Layout', !settlingNow.current && !moving ? 'settled' : 'pending');
    }
    if (!still && p.moving(now) && !raf.current) {
      raf.current = requestAnimationFrame(() => {
        raf.current = 0;
        paintNow();
      });
    }
  };

  // The painter, its size and its colours.
  useEffect(() => {
    const el = wrap.current;
    const e = edgesRef.current?.getContext('2d');
    const n = nodesRef.current?.getContext('2d');
    if (!el || !e || !n) return;
    const p = new RunPainter(e, n, readColours(el));
    painter.current = p;
    const size = () => {
      const box = el.getBoundingClientRect();
      p.resize(box.width || 900, box.height || 500, window.devicePixelRatio || 1);
      paintNow();
    };
    size();
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(size);
    ro?.observe(el);
    // A theme change repaints in the new colours.
    const mo = new MutationObserver(() => {
      p.setColours(readColours(el));
      paintNow();
    });
    mo.observe(document.documentElement, { attributes: true });
    const scheme = window.matchMedia?.('(prefers-color-scheme: dark)');
    const onScheme = () => {
      p.setColours(readColours(el));
      paintNow();
    };
    scheme?.addEventListener('change', onScheme);
    // A tab brought back paints the map as it is now: animation frames do not run while hidden.
    const onVisible = () => {
      if (document.visibilityState === 'visible') paintNow();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      ro?.disconnect();
      mo.disconnect();
      scheme?.removeEventListener('change', onScheme);
      document.removeEventListener('visibilitychange', onVisible);
      cancelAnimationFrame(raf.current);
      raf.current = 0;
      window.clearTimeout(stillTimer.current);
      painter.current = null;
    };
    // The painter lives as long as the map.
  }, []);

  // Each new scene: the first with pages, and any large batch, is drawn settled (note 031, fix 1).
  useLayoutEffect(() => {
    const p = painter.current;
    if (!p) return;
    const settled =
      !everPainted.current ||
      document.visibilityState === 'hidden' ||
      scene.nodes.length - p.size > BATCH_SETTLED;
    p.update(scene, performance.now(), settled);
    if (scene.nodes.length > 0) everPainted.current = true;
    if (!prefersReducedMotion()) {
      paintNow();
      return;
    }
    // Reduced motion (note 031, fix 2): the still map fills in steps, once a second, nothing moving.
    const wait = lastStill.current + STILL_STEP_MS - performance.now();
    window.clearTimeout(stillTimer.current);
    const go = () => {
      lastStill.current = performance.now();
      paintNow();
    };
    if (wait <= 0) go();
    else stillTimer.current = window.setTimeout(go, wait);
  }, [scene, laidOut]);

  return (
    <div
      ref={wrap}
      className={`${styles.map}${final ? ` ${styles.final}` : ''}${className ? ` ${className}` : ''}`}
      role="img"
      aria-label={label}
      data-v2-run-map=""
      data-v2-map=""
      data-v2-layout="pending"
    >
      <span ref={glow} className={styles.glow} aria-hidden="true" />
      <canvas ref={edgesRef} className={`${styles.canvas} ${styles.edges}`} aria-hidden="true" />
      <canvas
        ref={nodesRef}
        className={styles.canvas}
        aria-hidden="true"
        data-v2-drawn-nodes="0"
        data-v2-midway="0"
      />
    </div>
  );
});
