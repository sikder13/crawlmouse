import type { Metadata } from 'next';
import { MarketingFonts } from '@/components/v2/MarketingFonts';
import { ProductScreen } from '@/components/v2/screens/product/ProductScreen';
import { accountDoorEnabled, checksPublicEnabled } from '@/lib/auth/flags';
import { agencySalesOpen, billingPublic } from '@/lib/billing/flags';
import { shownFeatures } from '@/lib/feature-switch';
import { socialCardPath } from '@/lib/v2/social-card';
import { socialMetadata } from '@/lib/v2/social-metadata';
import { sprintPublic } from '@/lib/v2/sprint-flags';
import { productView } from '@/lib/v2/view/product';
import '@/styles/v2/tokens.css';

// The flags and the Goal 1 switch (V2_HIDE_FEATURES) are read here, at build time: the page and its
// metadata are static, so a change to either takes a redeploy.
const view = productView(
  {
    billing: billingPublic(),
    agencySales: agencySalesOpen(),
    accountDoor: accountDoorEnabled(),
    checksPublic: checksPublicEnabled(),
  },
  shownFeatures(),
  // The sprint features on for everyone, read at build time as well.
  sprintPublic(),
);

/** Indexable (the root layout's robots apply); canonical to its own address, and shared as itself. */
export const metadata: Metadata = {
  title: view.title,
  description: view.description,
  alternates: { canonical: '/product' },
  ...socialMetadata({
    path: '/product',
    title: view.title,
    description: view.description,
    image: socialCardPath('product'),
  }),
};

/**
 * The Product page (note 030). Served whatever the flags say. Its audit forms post to
 * `POST /api/checks`, which answers only while V2_CHECKS_PUBLIC is on; with that flag off each
 * form is a link to the home's audit instead. Turnstile and the rate limits are that route's, as
 * for every other audit form.
 */
export default function ProductPage() {
  return (
    <MarketingFonts>
      <ProductScreen data={view} audit={checksPublicEnabled() ? 'live' : 'home-link'} />
    </MarketingFonts>
  );
}
