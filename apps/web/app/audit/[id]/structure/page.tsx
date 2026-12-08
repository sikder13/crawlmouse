import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { checksPublicEnabled } from '@/lib/auth/flags';
import { auditHrefs } from '../_lib/hrefs';
import { checkPageMetadata } from '../_lib/page-metadata';
import { SegmentPage } from '../_lib/ReadyPage';

/** A read that stalls is bounded (lib/supabase/bounded-fetch.ts); the page itself never runs past this. */
export const maxDuration = 30;

type Params = Promise<{ id: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { id } = await params;
  return checkPageMetadata(id, auditHrefs(id).segment('structure'), 'into-errors');
}

export default async function AuditSegmentPage({ params }: { params: Params }) {
  if (!checksPublicEnabled()) return notFound();
  return <SegmentPage id={(await params).id} segment="structure" />;
}
