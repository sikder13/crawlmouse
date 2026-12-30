'use client';

import '@/styles/v2/tokens.css';
import { SegmentError, type SegmentErrorProps } from '@/components/v2/screens/support/SegmentError';

/** The error boundary of the Timeline: a read that failed is said, not drawn as a quiet day. */
export default function TimelineError(props: SegmentErrorProps) {
  return <SegmentError {...props} />;
}
