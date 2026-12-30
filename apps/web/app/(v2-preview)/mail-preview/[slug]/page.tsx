import { notFound } from 'next/navigation';
import { LAB_PREVIEW_HOST } from '../../../../lib/v2/mail/templates/preview-index';
import { mailPreview } from '../../../../lib/v2/mail/templates/previews';
import { previewOnly } from '../../v2-preview/_preview/guard';
import { MailPreviewPage } from '../_lib/MailPreviewPage';

interface Props {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

async function Body({ params, searchParams }: Props) {
  const preview = mailPreview((await params).slug);
  if (!preview) notFound();
  const lab = (await searchParams).site === 'lab';
  return <MailPreviewPage preview={preview} host={lab ? LAB_PREVIEW_HOST : undefined} />;
}

/**
 * One email template on fixture data (CC-28 D2); `?site=lab` shows an incident mail for the lab site.
 * Development only: the guard runs before anything.
 */
export default function MailPreviewSlug(props: Props) {
  previewOnly();
  return <Body {...props} />;
}
