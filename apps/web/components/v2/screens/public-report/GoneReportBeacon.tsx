'use client';

import { useParams } from 'next/navigation';
import { ReportViewBeacon } from './ReportViewBeacon';

/** The view of a share that no longer opens (S-13). A not-found page is given no params of its own. */
export function GoneReportBeacon() {
  const slug = useParams<{ slug?: string }>()?.slug;
  return typeof slug === 'string' ? <ReportViewBeacon slug={slug} share /> : null;
}
