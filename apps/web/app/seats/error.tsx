'use client';

import '@/styles/v2/tokens.css';
import { SegmentError, type SegmentErrorProps } from '@/components/v2/screens/support/SegmentError';

/** The error boundary of Seats (U-1). */
export default function SeatsError(props: SegmentErrorProps) {
  return <SegmentError {...props} />;
}
