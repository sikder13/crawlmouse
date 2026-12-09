'use client';

import { useEffect } from 'react';
import { c } from './classes';

const SVG = 'http://www.w3.org/2000/svg';

/** The delay between log lines as they print, in ms. */
const LINE_MS = 260;

const svgEl = (name: string, attrs: Record<string, string | number>): SVGElement => {
  const el = document.createElementNS(SVG, name) as SVGElement;
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
};

/**
 * The page's motion, every piece of which carries meaning, inside the element `rootId` names:
 * - the thread: a crawl path from the hero's evidence down the left gutter, a node at each chapter,
 *   lit as far as the reader has scrolled (hidden at 760 px and below by the stylesheet);
 * - the grade's parts and the template bars fill when they come into view;
 * - the audit log prints line by line when it comes into view.
 *
 * Under reduced motion each is drawn at its end state at once: the thread fully lit and not
 * following the scroll, the bars full, every log line printed. The thread is decoration
 * (`aria-hidden` in the markup); the bars and lines are readable in full without this script,
 * because only their animation's start state is set by it.
 */
export function ProductMotion({ rootId }: { rootId: string }) {
  useEffect(() => {
    const root = document.getElementById(rootId);
    if (!root) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const svg = root.querySelector<SVGSVGElement>('[data-thread]');
    const from = root.querySelector<HTMLElement>('[data-thread-from]');

    // What a scroll changes, cached when the thread is built: the scroll then reads no layout and
    // rebuilds nothing (note 101: the scroll handler measured the page and redrew every svg).
    let top = 0; // the story's top, in page coordinates
    let H = 0;
    let ey = 0;
    let kickers: { el: HTMLElement; y: number }[] = [];
    let lights: { el: SVGElement; y: number }[] = [];
    let clips: SVGElement[] = [];
    const litOf = () => (reduce ? H : window.scrollY - top + window.innerHeight * 0.6);

    /** Lights what the reader has scrolled past: classes and the lit clip's height only. */
    const update = () => {
      const litY = litOf();
      const on = c('on');
      for (const k of kickers) k.el.classList.toggle(on, litY > k.y);
      for (const l of lights) l.el.classList.toggle(on, litY > l.y);
      const h = String(Math.max(ey, litY));
      for (const r of clips) r.setAttribute('height', h);
    };

    const draw = () => {
      if (!svg || !from) return;
      const sr = root.getBoundingClientRect();
      const W = root.clientWidth;
      H = root.scrollHeight;
      top = sr.top + window.scrollY;
      const x = Math.max(16, (W - 1200) / 2 + 40) - 22;
      const ev = from.getBoundingClientRect();
      ey = ev.bottom - sr.top;
      const ex = ev.left - sr.left + 28;
      const nodes = [...root.querySelectorAll<HTMLElement>('[data-node]')].map((n) => {
        const pk = n.querySelector<HTMLElement>('[data-kicker]') ?? n.querySelector('h2')!;
        const r = pk.getBoundingClientRect();
        return { pk, y: r.top - sr.top + r.height / 2, px: r.left - sr.left };
      });
      if (!nodes.length) return;
      const join = ey + 110; // where the hero's curve meets the gutter's line
      const last = nodes[nodes.length - 1]!.y;
      const curve = `M${ex} ${ey} C ${ex} ${ey + 60}, ${x} ${ey + 30}, ${x} ${join}`;
      const line = `M${x} ${join} L ${x} ${last}`;
      kickers = nodes
        .filter((n) => n.pk.hasAttribute('data-kicker'))
        .map((n) => ({ el: n.pk, y: n.y }));
      lights = [];
      clips = [];
      const lightAt = (el: SVGElement, y: number) => {
        lights.push({ el, y });
        return el;
      };

      // The thread is drawn in pieces, each an svg over only the strip it draws in and holding only
      // what is drawn there: the hero's curve, the gutter's line with its nodes and twigs, and each
      // branch out to its chapter. One svg across the page, or a path whose box reaches past its
      // strip, would sit under the text, and a picture under text leaves a contrast checker unable
      // to tell the text's background.
      const lit = (d: string, clipId: string): SVGElement[] => {
        const clip = svgEl('clipPath', { id: clipId });
        const rect = svgEl('rect', { x: 0, y: 0, width: W, height: ey });
        clips.push(rect);
        clip.append(rect);
        return [
          svgEl('path', { class: c('trail'), d }),
          clip,
          svgEl('path', { class: c('lit'), d, 'clip-path': `url(#${clipId})` }),
        ];
      };
      const gutter: SVGElement[] = lit(line, `${rootId}-lit-line`);
      nodes.forEach((n, i) => {
        gutter.push(lightAt(svgEl('circle', { class: c('node'), cx: x, cy: n.y, r: 5 }), n.y));
        const next = nodes[i + 1];
        if (!next) return;
        for (let k = 1; k < 4; k++) {
          const ty = n.y + ((next.y - n.y) * k) / 4;
          const len = 8 + ((i * 7 + k * 5) % 14);
          gutter.push(
            svgEl('line', { class: c('twig'), x1: x, y1: ty, x2: x - len, y2: ty - len * 0.6 }),
            lightAt(
              svgEl('circle', { class: c('twig'), cx: x - len, cy: ty - len * 0.6, r: 2 }),
              ty,
            ),
          );
        }
      });
      // [left, top, width, height, what is drawn there], in the story's coordinates.
      const GX = x + 14; // the line, the nodes' 5px radius and the lit path's 6px glow
      const pieces: [number, number, number, number, SVGElement[]][] = [
        [0, join - 6, GX, H - (join - 6), gutter],
        [0, ey - 10, Math.max(GX, ex + 14), join - (ey - 10), lit(curve, `${rootId}-lit-curve`)],
        ...nodes
          .filter((n) => n.px > x + 8)
          .map((n): [number, number, number, number, SVGElement[]] => [
            x,
            n.y - 4,
            n.px + 2 - x,
            8,
            [
              lightAt(
                svgEl('line', { class: c('branch'), x1: x, y1: n.y, x2: n.px, y2: n.y }),
                n.y,
              ),
            ],
          ]),
      ];
      root.querySelectorAll('[data-thread-piece]').forEach((p) => p.remove());
      pieces.forEach(([x0, y0, w, h, drawn], k) => {
        const piece =
          k === 0
            ? svg
            : svgEl('svg', { class: c('thread'), 'aria-hidden': 'true', 'data-thread-piece': '' });
        const width = Math.max(0, w);
        const height = Math.max(0, h);
        piece.setAttribute('width', String(width));
        piece.setAttribute('height', String(height));
        piece.setAttribute('viewBox', `${x0} ${y0} ${width} ${height}`);
        piece.setAttribute('style', `left:${x0}px;top:${y0}px`);
        piece.replaceChildren(...drawn);
        if (k > 0) svg.after(piece);
      });
      update();
    };

    // One update a frame, however many scroll events arrive in it.
    let frame = 0;
    const onScroll = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        update();
      });
    };

    const observers: IntersectionObserver[] = [];
    const once = (el: Element | null, run: () => void, threshold = 0.35) => {
      if (!el) return;
      if (reduce) return run();
      const o = new IntersectionObserver(
        (entries) => {
          if (entries.some((e) => e.isIntersecting)) {
            run();
            o.disconnect();
          }
        },
        { threshold },
      );
      o.observe(el);
      observers.push(o);
    };
    // The start state is set here, not in the markup, so the page reads in full without script.
    const fills = root.querySelectorAll('[data-fill]');
    const log = root.querySelector('[data-log]');
    const lines = log ? [...log.querySelectorAll('li')] : [];
    if (!reduce) {
      fills.forEach((el) => el.classList.remove(c('go')));
      lines.forEach((li) => li.classList.remove(c('on')));
    }
    fills.forEach((el) => once(el, () => el.classList.add(c('go'))));
    // The lines print one after another through transition delays, not timers, so a screenshot
    // that finishes transitions sees the log printed.
    lines.forEach((li, i) => {
      if (!reduce) li.style.transitionDelay = `${i * LINE_MS}ms`;
    });
    once(log, () => lines.forEach((li) => li.classList.add(c('on'))), 0.3);

    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(root);
    if (!reduce) window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', draw);
    void document.fonts?.ready.then(draw);
    return () => {
      ro.disconnect();
      window.removeEventListener('scroll', onScroll);
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', draw);
      observers.forEach((o) => o.disconnect());
    };
  }, [rootId]);
  return null;
}
