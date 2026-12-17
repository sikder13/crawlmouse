'use client';

import type { AnchorHTMLAttributes } from 'react';
import { track } from '../../lib/analytics';
import { ctaProps, type CtaLocation } from './funnel-props';

/**
 * A link that is a tracked call to action (A-2): one `cta_clicked {cta_id, location, destination}`
 * per click, sent at once since the page is left right after. Renders the same `<a>` it is given.
 */
export function CtaLink({
  ctaId,
  location,
  href,
  ...anchor
}: { ctaId: string; location: CtaLocation; href: string } & Omit<
  AnchorHTMLAttributes<HTMLAnchorElement>,
  'href' | 'onClick'
>) {
  return (
    <a
      {...anchor}
      href={href}
      onClick={() => track('cta_clicked', ctaProps(ctaId, location, href), { instant: true })}
    />
  );
}
