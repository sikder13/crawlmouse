'use client';

import { useEffect } from 'react';

/**
 * Takes a link such as `/sites/<id>#settings` to its part of the page (#653). The page arrives after
 * its loading skeleton, and the browser can finish looking for the anchor before the part it names
 * is there: it then stays at the top. Once the page is in place, this goes to the anchor, unless the
 * reader or the browser has already scrolled.
 */
export function OpenAtHash() {
  useEffect(() => {
    const id = window.location.hash.slice(1);
    if (id && window.scrollY === 0) document.getElementById(id)?.scrollIntoView();
  }, []);
  return null;
}
