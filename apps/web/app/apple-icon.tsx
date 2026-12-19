import { ImageResponse } from 'next/og';
import { ShareIcon } from '@/lib/v2/social-card';

// 180×180 brand mark — used as the apple-touch-icon AND as the schema.org Organization/Article logo
// (Google wants a logo larger than the 32×32 favicon). The mouse mark on the v2 canvas (issue #426).
export const size = { width: 180, height: 180 };
export const contentType = 'image/png';

export default function AppleIcon() {
  return new ImageResponse(<ShareIcon size={size.width} />, { ...size });
}
