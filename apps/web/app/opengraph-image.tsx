import { ImageResponse } from 'next/og';
import { checksPublicEnabled } from '@/lib/auth/flags';
import { V1_SHARE_CARD, V2_SHARE_CARD } from '@/lib/seo/site-copy';
import { RootShareCard, shareFonts } from '@/lib/v2/social-card';

// Default social card for every page that doesn't define its own. Next auto-wires this into the
// page metadata (og:image + twitter:image), so shares render a branded 1200×630 card.
// CC-40 D2: its words are v2's while V2_CHECKS_PUBLIC is on (the card is built with the site, so the
// flag is read at build); with it off they are v1's (lib/seo/flags-off-v1.test.tsx). Either way it is
// drawn on the v2 tokens (issue #426).
const card = () => (checksPublicEnabled() ? V2_SHARE_CARD : V1_SHARE_CARD);

export const alt = card().alt;
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default function OpengraphImage() {
  const { headline, sub, footer } = card();
  return new ImageResponse(<RootShareCard headline={headline} sub={sub} footer={footer} />, {
    ...size,
    fonts: shareFonts(),
  });
}
