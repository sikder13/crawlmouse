'use client';

import '@/styles/v2/tokens.css';
import { SegmentError, type SegmentErrorProps } from '@/components/v2/screens/support/SegmentError';

/** The error boundary of Competitors (U-1). */
export default function CompetitorsError(props: SegmentErrorProps) {
  return <SegmentError {...props} />;
}
