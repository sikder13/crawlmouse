'use client';

import { useEffect } from 'react';
import s from './Home.module.css';

/** What the motion needs from the story: the figures it counts up to, and the crawl's steps. */
export interface HomeMotionProps {
  story: {
    pages: number;
    links: number;
    seconds: number;
    clock: string;
    crawlSteps: readonly string[];
    seo: { letter: string; score: number };
  };
}

/** The approved file's timeline, in milliseconds: crawl, crawlers, the reveal, settled. */
const T = { crawlers: 6200, reveal: 10600, settle: 18800, end: 20000, crawlEnd: 6200 - 700 };
const ORDER = ['crawl', 'crawlers', 'reveal'] as const;
const ROWS = 9;

const cls = (name: string) => s[name] ?? '';
const toggle = (el: Element | null | undefined, name: string, on: boolean) => {
  const k = cls(name);
  if (el && k) el.classList.toggle(k, on);
};
const clamp = (x: number) => Math.max(0, Math.min(1, x));
const easeOut = (x: number) => 1 - Math.pow(1 - x, 3);
const mmss = (sec: number) =>
  `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;

/** Lights a readout's dots row by row, `p` from 0 to 1 (the design's `roShow`). */
function lightReadout(svg: Element | null, p: number) {
  svg?.querySelectorAll('circle').forEach((d) => {
    const lit =
      d.getAttribute('data-v') === '1' && p >= (Number(d.getAttribute('data-y')) + 1) / (ROWS + 1);
    toggle(d, 'on', lit);
  });
}

/**
 * Home's motion (note 057): the demo window plays the example audit, the story's chapters arrive,
 * and the close echoes the typed domain. The server renders the finished frame, so without this
 * script, and with reduced motion, the page shows every result at once.
 */
export function HomeMotion({ story }: HomeMotionProps) {
  useEffect(() => {
    const root = document.querySelector<HTMLElement>('[data-v2-home]');
    if (!root) return;
    const h = <E extends Element = HTMLElement>(name: string) =>
      root.querySelector<E>(`[data-h="${name}"]`);
    const cleanups: (() => void)[] = [];
    const on = (
      target: Window | Document,
      type: 'resize' | 'scroll' | 'visibilitychange',
      fn: () => void,
      opts?: AddEventListenerOptions,
    ) => {
      target.addEventListener(type, fn, opts);
      cleanups.push(() => target.removeEventListener(type, fn, opts));
    };
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    toggle(root, 'rm', reduce);

    // ---- the window: sized so the headline, the box and the whole window share the first screen
    const win = h('win');
    const map = h<SVGSVGElement>('map');
    const size = () => {
      if (!win) return;
      const phone = innerWidth <= 760;
      win.style.height = 'auto';
      const stage = win.parentElement!;
      const top =
        stage.getBoundingClientRect().top +
        scrollY +
        parseFloat(getComputedStyle(stage).paddingTop);
      const header = document.querySelector('header')?.getBoundingClientRect().height ?? 64;
      const avail = phone ? innerHeight - top - 12 : innerHeight - header - 64;
      const w = win.clientWidth;
      const hmax = Math.min(phone ? 560 : 780, w / (phone ? 0.7 : 1.5));
      const hmin = phone ? 270 : 330;
      win.style.height = `${Math.round(Math.max(hmin, Math.min(avail, hmax)))}px`;
      if (map) {
        const narrow = win.clientWidth <= 640;
        map.setAttribute('viewBox', narrow ? '118 6 424 420' : '0 0 640 430');
        map.setAttribute('preserveAspectRatio', narrow ? 'xMidYMid slice' : 'xMidYMid meet');
      }
    };
    size();
    on(window, 'resize', size);

    // ---- the demo's sequence
    const scenes = {
      crawl: h('s-crawl'),
      crawlers: h('s-crawlers'),
      reveal: h('s-reveal'),
    };
    const steps = [...(h('steps2')?.querySelectorAll<HTMLElement>('[data-s]') ?? [])];
    const nodes = [...(map?.querySelectorAll<SVGElement>('[data-n]') ?? [])].sort(
      (a, b) => Number(a.dataset.n) - Number(b.dataset.n),
    );
    const edges = [...(map?.querySelectorAll<SVGElement>('[data-i]') ?? [])];
    const pills = [...(h('cr2')?.querySelectorAll<HTMLElement>('[data-tone]') ?? [])];
    const rowBodies = pills.map(
      (p) => p.closest(`.${cls('r')}`)?.querySelector(`.${cls('rb')}`) ?? null,
    );
    const lane = ['c1', 'c2', 'c3', 'c4'].map((n) => h(n));
    const c1t = h('c1t');
    const finds = h('finds');
    const findRows = finds ? [...finds.querySelectorAll(':scope > div')] : [];
    const readout = scenes.reveal?.querySelector(`.${cls('rvl')} svg[data-mx]`) ?? null;
    const [pg, lk, el, nowt, gl, m2, n2, ghost, replay] = [
      'pg',
      'lk',
      'el',
      'nowt',
      'gl',
      'm2',
      'n2',
      'ghostmap',
      'replay',
    ].map((n) => h(n));
    const score = story.seo.score;
    const stepsText = story.crawlSteps;

    let t = T.end;
    let last: number | null = null;
    let raf: number | null = null;
    let started = false;
    let shown = '';

    const scene = (n: (typeof ORDER)[number]) => {
      if (n === shown) return;
      shown = n;
      ORDER.forEach((k) => {
        toggle(scenes[k], 'on', k === n);
        toggle(scenes[k], 'gone', k !== n && ORDER.indexOf(k) < ORDER.indexOf(n));
        scenes[k]?.setAttribute('aria-hidden', k === n ? 'false' : 'true');
      });
    };

    const render = () => {
      scene(t >= T.reveal ? 'reveal' : t >= T.crawlers ? 'crawlers' : 'crawl');
      const settled = t >= T.settle;
      toggle(scenes.reveal, 'settled', settled);
      const j = ORDER.indexOf(shown as (typeof ORDER)[number]);
      steps.forEach((sp) => {
        const i = ORDER.indexOf(sp.dataset.s as (typeof ORDER)[number]);
        toggle(sp, 'on', i === j && !settled);
        toggle(sp, 'done', i < j || settled);
      });

      const cp = clamp(t / T.crawlEnd);
      const lit = Math.round(nodes.length * cp);
      nodes.forEach((n, i) => (n.style.opacity = i < lit ? '1' : '.34'));
      edges.forEach((e) => (e.style.opacity = Number(e.dataset.i) < lit ? '.9' : '.1'));
      const pages = Math.max(1, Math.round(story.pages * cp));
      if (pg) pg.textContent = pages.toLocaleString('en-US');
      if (lk) lk.textContent = Math.round(story.links * cp).toLocaleString('en-US');
      if (el) el.textContent = mmss(story.seconds * cp);
      if (nowt)
        nowt.textContent =
          stepsText[Math.min(stepsText.length - 1, Math.floor(cp * stepsText.length))] ?? '';

      const ct = t - T.crawlers;
      pills.forEach((p, i) => {
        const done = ct > 500 + i * 380;
        const tone = done ? p.dataset.tone! : 'wait';
        if (p.dataset.now !== tone) {
          p.dataset.now = tone;
          p.className = `${cls('pill')} ${cls(tone)}`;
          p.textContent = done ? p.dataset.label! : 'testing';
        }
        toggle(rowBodies[i], 'on', done);
      });

      const rt = t - T.reveal;
      toggle(gl, 'on', rt > 350);
      lightReadout(readout, clamp((rt - 300) / 1000));
      const sweep = easeOut(clamp((rt - 650) / 1100));
      if (m2) m2.style.width = `${score * sweep}%`;
      if (n2) n2.textContent = String(Math.round(score * sweep));
      findRows.forEach((f, i) => toggle(f, 'on', rt > 1900 + i * 700));
      toggle(finds, 'done', rt > 1900 + findRows.length * 700);
      toggle(ghost, 'on', rt > 200);

      const live = [
        t > 500 && rt < 300,
        cp >= 0.98 && rt < 300,
        ct > 500 + pills.length * 380 + 200 && rt < 300,
        false,
      ];
      const vis = live.map((v, i) => v && live.slice(i + 1).filter(Boolean).length < 3);
      lane.forEach((card, i) => {
        toggle(card, 'on', vis[i]!);
        toggle(card, 'out', live[i]! && !vis[i]);
      });
      if (c1t)
        c1t.textContent =
          cp < 1
            ? `Reading page ${pages.toLocaleString('en-US')} of ${story.pages.toLocaleString('en-US')}`
            : `${story.pages.toLocaleString('en-US')} pages read · ${story.clock}`;
      toggle(replay, 'on', t >= T.end);
      toggle(win, 'playing', raf !== null);
    };

    const onScreen = () => {
      const r = win?.getBoundingClientRect();
      return !!r && r.bottom > innerHeight * 0.25 && r.top < innerHeight * 0.75;
    };
    const fullyInView = () => {
      const r = win?.getBoundingClientRect();
      return !!r && r.top >= -1 && r.bottom <= innerHeight + 1;
    };
    const tick = (now: number) => {
      if (document.hidden || !onScreen()) {
        last = null;
        raf = null;
        return;
      }
      if (last !== null) t += Math.min(now - last, 50);
      last = now;
      render();
      if (t < T.end) raf = requestAnimationFrame(tick);
      else {
        raf = null;
        render();
      }
    };
    const play = (fromStart: boolean) => {
      started = true;
      if (fromStart) t = 0;
      if (reduce) {
        t = T.end;
        render();
        return;
      }
      if (raf === null) {
        last = null;
        raf = requestAnimationFrame(tick);
      }
    };
    const maybeStart = () => {
      if (!started && !reduce && fullyInView()) play(false);
    };

    if (!reduce) {
      t = 0;
      render();
      requestAnimationFrame(() => {
        size();
        maybeStart();
      });
      on(
        window,
        'scroll',
        () => {
          maybeStart();
          if (started && raf === null && t < T.end && onScreen()) play(false);
        },
        { passive: true },
      );
      on(document, 'visibilitychange', () => {
        if (!document.hidden && started && t < T.end) play(false);
      });
    }
    const onReplay = () => play(true);
    replay?.addEventListener('click', onReplay);
    cleanups.push(() => replay?.removeEventListener('click', onReplay));
    on(document, 'visibilitychange', () => toggle(root, 'hid', document.hidden));

    // ---- the story: chapters arrive; the table resolves and the packet types as they come in
    const story$ = h('story');
    const observers: IntersectionObserver[] = [];
    if (story$) {
      const frames = [
        ...story$.querySelectorAll(
          ['frame', 'ba2', 'split2', 'realcard', 'cards3', 'echo']
            .map((n) => `.${cls('chap')} .${cls(n)}`)
            .concat([`.${cls('realcard')}`, `.${cls('cards3')}`, `.${cls('echo')}`])
            .join(','),
        ),
      ];
      const tbl = h('tbl');
      const tablePills = tbl ? [...tbl.querySelectorAll<HTMLElement>(`.${cls('pill')}`)] : [];
      const finals = tablePills.map((p) => [p.className, p.textContent ?? ''] as const);
      const packet = h('ppacket');
      const lines = packet ? [...packet.querySelectorAll(`.${cls('ln')}`)] : [];
      if (!reduce) {
        frames.forEach((f) => toggle(f, 'rise', true));
        tablePills.forEach((p) => {
          p.className = `${cls('pill')} ${cls('wait')}`;
          p.textContent = 'testing';
        });
        lines.forEach((l) => toggle(l, 'on', false));
      }
      const io = new IntersectionObserver(
        (es) =>
          es.forEach((e) => {
            if (!e.isIntersecting) return;
            const f = e.target;
            toggle(f, 'in', true);
            io.unobserve(f);
            if (tbl && f.contains(tbl))
              tablePills.forEach((p, i) =>
                setTimeout(
                  () => {
                    p.className = finals[i]![0];
                    p.textContent = finals[i]![1];
                  },
                  350 + i * 160,
                ),
              );
            if (packet && f.contains(packet))
              lines.forEach((l, i) => setTimeout(() => toggle(l, 'on', true), 250 + i * 110));
          }),
        { threshold: 0.25 },
      );
      if (!reduce) frames.forEach((f) => io.observe(f));
      observers.push(io);

      // Watched: the switches turn on in sequence as the panel arrives.
      const switches = [...story$.querySelectorAll(`.${cls('sw')}`)];
      if (!reduce && switches.length > 0) {
        switches.forEach((w) => toggle(w, 'off', true));
        const io2 = new IntersectionObserver(
          (es) =>
            es.forEach((e) => {
              if (!e.isIntersecting) return;
              io2.disconnect();
              switches.forEach((w, i) => setTimeout(() => toggle(w, 'off', false), 300 + i * 260));
            }),
          { threshold: 0.5 },
        );
        io2.observe(switches[0]!.closest(`.${cls('frame')}`) ?? switches[0]!);
        observers.push(io2);
      }

      // The thread down the story's left edge, lit as far as the reader has scrolled.
      const thread = h<SVGSVGElement>('thread');
      const drawThread = () => {
        if (!thread) return;
        // The thread is inside the story, so it is collapsed before the story is measured: measured
        // at its old height, it would hold the page as tall as the tallest window it has been drawn in.
        thread.setAttribute('height', '0');
        const sr = story$.getBoundingClientRect();
        const W = story$.clientWidth;
        const H = story$.scrollHeight;
        thread.setAttribute('width', String(W));
        thread.setAttribute('height', String(H));
        thread.setAttribute('viewBox', `0 0 ${W} ${H}`);
        const x = Math.max(16, (W - 1200) / 2 + 40) - 22;
        const marks = [...story$.querySelectorAll('[data-node]')].map((n) => {
          const pk = n.querySelector(`.${cls('pillk')}`) ?? n.querySelector('h2') ?? n;
          const r = pk.getBoundingClientRect();
          return { pk, y: r.top - sr.top + r.height / 2, px: r.left - sr.left };
        });
        if (marks.length === 0) return;
        const y0 = marks[0]!.y;
        const y1 = marks[marks.length - 1]!.y;
        const litY = -sr.top + innerHeight * 0.62;
        const parts: string[] = [
          `<path class="${s.base ?? ''}" d="M${x} ${y0} L${x} ${y1}"/>`,
          `<clipPath id="home-lit"><rect x="0" y="0" width="${W}" height="${Math.max(0, litY)}"/></clipPath>`,
          `<path class="${cls('lit')}" d="M${x} ${y0} L${x} ${y1}" clip-path="url(#home-lit)"/>`,
        ];
        marks.forEach((m, i) => {
          const lit = litY > m.y;
          if (m.pk.classList.contains(cls('pillk'))) toggle(m.pk, 'on', lit);
          if (m.px > x + 8)
            parts.push(
              `<line class="${cls('branch')} ${lit ? cls('on') : ''}" x1="${x}" y1="${m.y}" x2="${m.px}" y2="${m.y}"/>`,
            );
          parts.push(
            `<circle class="${cls('node')} ${lit ? cls('on') : ''}" cx="${x}" cy="${m.y}" r="5"/>`,
          );
          const next = marks[i + 1];
          if (next)
            for (let k = 1; k < 4; k++) {
              const ty = m.y + ((next.y - m.y) * k) / 4;
              const len = 8 + ((i * 7 + k * 5) % 14);
              parts.push(
                `<line class="${cls('twig')}" x1="${x}" y1="${ty}" x2="${x - len}" y2="${ty - len * 0.6}"/>`,
                `<circle class="${cls('twig')} ${litY > ty ? cls('on') : ''}" cx="${x - len}" cy="${ty - len * 0.6}" r="2"/>`,
              );
            }
        });
        thread.innerHTML = parts.join('');
      };
      drawThread();
      on(window, 'scroll', drawThread, { passive: true });
      on(window, 'resize', drawThread);
      void document.fonts?.ready.then(drawThread);
      const late = setTimeout(drawThread, 300);
      cleanups.push(() => clearTimeout(late));
    }

    // ---- the plan cards follow the pointer on desktop, and light by scroll position on touch
    const cards = [...root.querySelectorAll<HTMLElement>(`.${cls('pc')}`)];
    cards.forEach((card) => {
      const move = (e: PointerEvent) => {
        const r = card.getBoundingClientRect();
        card.style.setProperty('--v2-m2-mx', `${e.clientX - r.left}px`);
        card.style.setProperty('--v2-m2-my', `${e.clientY - r.top}px`);
      };
      card.addEventListener('pointermove', move);
      cleanups.push(() => card.removeEventListener('pointermove', move));
    });
    if (matchMedia('(hover: none)').matches && cards.length > 0) {
      const io3 = new IntersectionObserver(
        (es) => es.forEach((e) => toggle(e.target, 'lit', e.isIntersecting)),
        { rootMargin: '-42% 0px -42% 0px' },
      );
      cards.forEach((card) => {
        card.style.setProperty('--v2-m2-mx', '50%');
        card.style.setProperty('--v2-m2-my', '30%');
        io3.observe(card);
      });
      observers.push(io3);
    }

    // ---- the close echoes the domain typed in either box
    const yourdom = h('yourdom');
    const fallback = yourdom?.textContent ?? '';
    const echo = (e: Event) => {
      const input = e.target as HTMLInputElement | null;
      if (!yourdom || input?.name !== 'url') return;
      const d = input.value
        .trim()
        .replace(/^https?:\/\//, '')
        .replace(/\/.*$/, '');
      yourdom.textContent = d || fallback;
    };
    root.addEventListener('input', echo);
    cleanups.push(() => root.removeEventListener('input', echo));

    return () => {
      if (raf !== null) cancelAnimationFrame(raf);
      observers.forEach((o) => o.disconnect());
      cleanups.forEach((f) => f());
    };
  }, [story]);

  return null;
}
