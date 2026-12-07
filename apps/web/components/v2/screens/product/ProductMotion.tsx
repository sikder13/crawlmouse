'use client';

import { useEffect } from 'react';
import { c } from './classes';

const SVG = 'http://www.w3.org/2000/svg';

/** The delay between log lines as they print, in ms. */
const LINE_MS = 260;

const svgEl = (name: string, attrs: Record<string, string | number>) => {
  const el = document.createElementNS(SVG, name);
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

    const draw = () => {
      if (!svg || !from) return;
      const sr = root.getBoundingClientRect();
      const W = root.clientWidth;
      const H = root.scrollHeight;
      svg.setAttribute('width', String(W));
      svg.setAttribute('height', String(H));
      svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
      const x = Math.max(16, (W - 1200) / 2 + 40) - 22;
      const ev = from.getBoundingClientRect();
      const ey = ev.bottom - sr.top;
      const ex = ev.left - sr.left + 28;
      const nodes = [...root.querySelectorAll<HTMLElement>('[data-node]')].map((n) => {
        const pk = n.querySelector<HTMLElement>('[data-kicker]') ?? n.querySelector('h2')!;
        const r = pk.getBoundingClientRect();
        return { pk, y: r.top - sr.top + r.height / 2, px: r.left - sr.left };
      });
      if (!nodes.length) return;
      const d = `M${ex} ${ey} C ${ex} ${ey + 60}, ${x} ${ey + 30}, ${x} ${ey + 110} L ${x} ${nodes[nodes.length - 1]!.y}`;
      const litY = reduce ? H : -sr.top + window.innerHeight * 0.6;
      const clipId = `${rootId}-lit`;
      svg.replaceChildren();
      svg.append(svgEl('path', { class: c('trail'), d }));
      const clip = svgEl('clipPath', { id: clipId });
      clip.append(svgEl('rect', { x: 0, y: 0, width: W, height: Math.max(ey, litY) }));
      svg.append(clip, svgEl('path', { class: c('lit'), d, 'clip-path': `url(#${clipId})` }));
      nodes.forEach((n, i) => {
        const on = litY > n.y;
        if (n.pk.hasAttribute('data-kicker')) n.pk.classList.toggle(c('on'), on);
        if (n.px > x + 8)
          svg.append(
            svgEl('line', {
              class: c(`branch${on ? ' on' : ''}`),
              x1: x,
              y1: n.y,
              x2: n.px,
              y2: n.y,
            }),
          );
        svg.append(svgEl('circle', { class: c(`node${on ? ' on' : ''}`), cx: x, cy: n.y, r: 5 }));
        const next = nodes[i + 1];
        if (!next) return;
        for (let k = 1; k < 4; k++) {
          const ty = n.y + ((next.y - n.y) * k) / 4;
          const len = 8 + ((i * 7 + k * 5) % 14);
          svg.append(
            svgEl('line', { class: c('twig'), x1: x, y1: ty, x2: x - len, y2: ty - len * 0.6 }),
            svgEl('circle', {
              class: c(`twig${litY > ty ? ' on' : ''}`),
              cx: x - len,
              cy: ty - len * 0.6,
              r: 2,
            }),
          );
        }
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
    if (!reduce) window.addEventListener('scroll', draw, { passive: true });
    window.addEventListener('resize', draw);
    void document.fonts?.ready.then(draw);
    return () => {
      ro.disconnect();
      window.removeEventListener('scroll', draw);
      window.removeEventListener('resize', draw);
      observers.forEach((o) => o.disconnect());
    };
  }, [rootId]);
  return null;
}
