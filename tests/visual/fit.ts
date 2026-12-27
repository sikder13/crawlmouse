import type { Page } from './pw';

/**
 * Text that does not fit where it is shown, at this width: an element whose own text sticks out of
 * its parent sideways, overflows its own box, ends past the viewport, is cut off by an ancestor
 * that hides overflow, or sits under a clip-path or clip. Text inside a horizontal scroll region is
 * exempt (that region is meant to scroll), as is screen-reader-only text, and text under
 * `clip-path: inset(50%)`, which clips all of it away: out of sight on purpose, not cut short (the
 * crawl screen's step list over the map while grades are computed, kept for a screen reader).
 */
export async function textThatDoesNotFit(page: Page) {
  return page.evaluate(() => {
    const out: string[] = [];
    const describe = (el: Element) =>
      `${el.tagName.toLowerCase()} "${(el.textContent ?? '').trim().slice(0, 40)}"`;
    const hides = (v: string) => v === 'hidden' || v === 'clip';
    for (const el of Array.from(document.querySelectorAll('body *'))) {
      if (
        el.closest('svg, [data-v2-scroll-region], [data-v2-sr-only], nextjs-portal, script, style')
      ) {
        continue;
      }
      const ownText = Array.from(el.childNodes).some(
        (n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').trim() !== '',
      );
      if (!ownText) continue;
      let clippedAway = false;
      for (let a: Element | null = el; a && a !== document.body; a = a.parentElement) {
        if (getComputedStyle(a).clipPath === 'inset(50%)') clippedAway = true;
      }
      if (clippedAway) continue;
      const style = getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) continue;
      const parent = el.parentElement;
      if (parent) {
        const p = parent.getBoundingClientRect();
        if (r.left < p.left - 1 || r.right > p.right + 1) {
          out.push(
            `${describe(el)} spans ${Math.round(r.left)}–${Math.round(r.right)}, parent ${Math.round(p.left)}–${Math.round(p.right)}`,
          );
        }
      }
      if (style.display !== 'inline') {
        if (
          el.scrollWidth > el.clientWidth + 1 &&
          style.overflowX !== 'auto' &&
          style.overflowX !== 'scroll'
        ) {
          out.push(`${describe(el)} is wider than its box: ${el.scrollWidth} > ${el.clientWidth}`);
        }
        if (hides(style.overflowY) && el.scrollHeight > el.clientHeight + 1) {
          out.push(
            `${describe(el)} is cut off at the bottom: ${el.scrollHeight} > ${el.clientHeight}`,
          );
        }
      }
      if (r.right > window.innerWidth + 1)
        out.push(`${describe(el)} ends past the viewport at ${Math.round(r.right)}`);
      for (let a: Element | null = el; a && a !== document.body; a = a.parentElement) {
        const c = getComputedStyle(a);
        if (c.clipPath !== 'none' || (c.clip !== 'auto' && c.clip !== '')) {
          out.push(`${describe(el)} is clipped by clip-path or clip on ${a.tagName.toLowerCase()}`);
          break;
        }
      }
      for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
        const s = getComputedStyle(a);
        const b = a.getBoundingClientRect();
        if (hides(s.overflowX) && (r.left < b.left - 1 || r.right > b.right + 1)) {
          out.push(`${describe(el)} is cut off sideways by an ancestor that hides overflow`);
          break;
        }
        if (hides(s.overflowY) && (r.top < b.top - 1 || r.bottom > b.bottom + 1)) {
          out.push(`${describe(el)} is cut off vertically by an ancestor that hides overflow`);
          break;
        }
      }
    }
    return out;
  });
}
