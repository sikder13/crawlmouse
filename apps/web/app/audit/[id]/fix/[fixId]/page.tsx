import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { checksPublicEnabled } from '@/lib/auth/flags';
import { noticeLine } from '@/lib/v2/copy/notices';
import { fixReadOf } from '@/lib/v2/pipeline/load-fixes';
import { auditHrefs } from '../../_lib/hrefs';
import { checkPageMetadata } from '../../_lib/page-metadata';
import { FixPage } from '../../_lib/ReadyPage';

/** A read that stalls is bounded (lib/supabase/bounded-fetch.ts); the page itself never runs past this. */
export const maxDuration = 30;

type Params = Promise<{ id: string; fixId: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { id, fixId } = await params;
  // The check alone: an unknown fix on a readable check keeps the page's metadata (noindex).
  return checkPageMetadata(id, auditHrefs(id).fix(fixId), 'none', fixReadOf(fixId));
}

export default async function AuditFixPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (!checksPublicEnabled()) return notFound();
  const { id, fixId } = await params;
  // The code alone: this page has no account time zone to say a retry time in.
  const notice = noticeLine({ notice: (await searchParams).notice }, 'UTC');
  return <FixPage id={id} fixId={fixId} notice={notice} />;
}
