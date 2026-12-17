'use client';

import { Button, type ButtonProps } from './Button';
import { track } from '../../lib/analytics';
import { ctaProps, type CtaLocation } from '../analytics/funnel-props';

/**
 * The v2 Button as a tracked call to action (A-2): a link that sends one `cta_clicked` per click,
 * at once, before the page is left.
 */
export function CtaButton({
  ctaId,
  location,
  href,
  ...button
}: { ctaId: string; location: CtaLocation; href: string } & Omit<ButtonProps, 'href' | 'onClick'>) {
  return (
    <Button
      {...button}
      href={href}
      onClick={() => track('cta_clicked', ctaProps(ctaId, location, href), { instant: true })}
    />
  );
}
