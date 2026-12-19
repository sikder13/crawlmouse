'use client';

import '@/styles/v2/tokens.css';
import { SegmentError, type SegmentErrorProps } from '@/components/v2/screens/support/SegmentError';

/** The error boundary of Reports and exports (U-1). */
export default function ReportsError(props: SegmentErrorProps) {
  return <SegmentError {...props} />;
}
