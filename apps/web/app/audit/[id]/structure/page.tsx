import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { checksPublicEnabled } from '@/lib/auth/flags';
import { auditHrefs } from '../_lib/hrefs';
import { auditMetadata } from '../_lib/metadata';
import { SegmentPage } from '../_lib/ReadyPage';

/** A read that stalls is bounded (lib/supabase/bounded-fetch.ts); the page itself never runs past this. */
export const maxDuration = 30;

type Params = Promise<{ id: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  return auditMetadata(auditHrefs((await params).id).segment('structure'));
}

export default async function AuditSegmentPage({ params }: { params: Params }) {
  if (!checksPublicEnabled()) return notFound();
  return <SegmentPage id={(await params).id} segment="structure" />;
}
