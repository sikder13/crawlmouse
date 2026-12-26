import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { checksPublicEnabled } from '@/lib/auth/flags';
import { auditHrefs } from '../_lib/hrefs';
import { checkPageMetadata } from '../_lib/page-metadata';
import { MapPage } from '../_lib/ReadyPage';

/** A read that stalls is bounded (lib/supabase/bounded-fetch.ts); the page itself never runs past this. */
export const maxDuration = 30;

type Params = Promise<{ id: string }>;
type Query = Promise<{ scope?: string | string[] }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { id } = await params;
  return checkPageMetadata(id, auditHrefs(id).map.hubs, 'all', 'map');
}

export default async function AuditMapPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Query;
}) {
  if (!checksPublicEnabled()) return notFound();
  // `?scope=all` draws every page; any other value is the hubs.
  const scope = (await searchParams).scope === 'all' ? 'all' : 'hubs';
  return <MapPage id={(await params).id} scope={scope} />;
}
