import { ImageResponse } from 'next/og';
import { ShareIcon } from '@/lib/v2/social-card';

// Favicon: the mouse mark on the v2 canvas (issue #426), generated so it needs no binary asset.
// Next auto-links it.
export const size = { width: 32, height: 32 };
export const contentType = 'image/png';

export default function Icon() {
  return new ImageResponse(<ShareIcon size={size.width} />, { ...size });
}
