import { notFound } from 'next/navigation';
import { TakedownFormV2 } from '@/app/(v2-kept)/_lib/TakedownFormV2';
import { LongformFrame } from '@/components/v2/screens/legal/LongformScreen';
import { checksPublicEnabled } from '@/lib/auth/flags';

export { metadata } from '@/app/takedown/page';

/**
 * `/takedown` on v2: the v2 form on the long-form template, drawn natively (issue #425), while
 * V2_CHECKS_PUBLIC is on (CC-36 D3, `V2_REWRITES`); a 404 with it off.
 */
export default function KeptTakedownPage() {
  if (!checksPublicEnabled()) return notFound();
  return (
    <LongformFrame>
      <TakedownFormV2 />
    </LongformFrame>
  );
}
