import type { ReactNode } from 'react';
import { MARKETING_FONT_VARIABLES } from '../../lib/marketing-fonts';

/**
 * Sets the approved design's three font variables around a route's screen (Home, Pricing, Product). The box
 * is `display: contents`, so it adds no box of its own to the layout.
 */
export function MarketingFonts({ children }: { children: ReactNode }) {
  return (
    <div className={MARKETING_FONT_VARIABLES} style={{ display: 'contents' }}>
      {children}
    </div>
  );
}
