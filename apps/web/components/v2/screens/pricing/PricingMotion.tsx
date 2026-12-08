'use client';

import { useEffect } from 'react';

/**
 * The plan cards' pointer glow, as the approved file's script does it (note 091): `pointermove` puts
 * the pointer's place in the card into --v2-m2-mx / --v2-m2-my, which the glow and the rim read. On a
 * screen with no hover, the card crossing the middle band of the screen takes `lit` instead, with the
 * glow at 50% / 30%. Under reduced motion the page root takes `rm`, and the CSS keeps the cards still.
 * Renders nothing; it finds its cards under `[data-v2-pricing]` by the module's class names.
 */
export function PricingMotion({ card, lit, rm }: { card: string; lit: string; rm: string }) {
  useEffect(() => {
    const root = document.querySelector<HTMLElement>('[data-v2-pricing]');
    if (!root) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
    const setRm = () => root.classList.toggle(rm, reduce.matches);
    setRm();
    reduce.addEventListener?.('change', setRm);
    const cards = Array.from(root.querySelectorAll<HTMLElement>(`.${card}`));
    const off: (() => void)[] = [];
    cards.forEach((el) => {
      const move = (e: PointerEvent) => {
        const r = el.getBoundingClientRect();
        el.style.setProperty('--v2-m2-mx', `${e.clientX - r.left}px`);
        el.style.setProperty('--v2-m2-my', `${e.clientY - r.top}px`);
      };
      el.addEventListener('pointermove', move);
      off.push(() => el.removeEventListener('pointermove', move));
    });
    let io: IntersectionObserver | null = null;
    if (window.matchMedia('(hover: none)').matches && cards.length > 0) {
      io = new IntersectionObserver(
        (es) => es.forEach((e) => e.target.classList.toggle(lit, e.isIntersecting)),
        { rootMargin: '-42% 0px -42% 0px' },
      );
      cards.forEach((el) => {
        el.style.setProperty('--v2-m2-mx', '50%');
        el.style.setProperty('--v2-m2-my', '30%');
        io!.observe(el);
      });
    }
    return () => {
      off.forEach((f) => f());
      io?.disconnect();
      reduce.removeEventListener?.('change', setRm);
    };
  }, [card, lit, rm]);
  return null;
}
