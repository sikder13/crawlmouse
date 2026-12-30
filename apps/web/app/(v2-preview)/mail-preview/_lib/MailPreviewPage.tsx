import { MARK_PATH } from '../../../../lib/v2/mail/layout';
import { mailUrl } from '../../../../lib/v2/mail/links';
import type { MailPreview } from '../../../../lib/v2/mail/templates/previews';
import { MailFrame } from './MailFrame';

/**
 * The message's HTML with its mark loaded from this deployment (`public/email/`) rather than from the
 * mail origin, which off https is production's: a preview, and the screenshot taken of it, then shows
 * the file this build ships, whatever production serves at the time.
 */
export const previewHtml = (html: string): string => html.split(mailUrl(MARK_PATH)).join(MARK_PATH);

const MONO = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

/** A template's preview: its subject, its HTML part in a frame, then its text part. */
export function MailPreviewPage({ preview, host }: { preview: MailPreview; host?: string }) {
  const m = preview.render({ host });
  return (
    <main style={{ background: 'var(--v2-bg)', color: 'var(--v2-fg)', padding: '16px 0' }}>
      <p style={{ font: `13px/1.5 ${MONO}`, margin: '0 16px 12px' }}>
        <strong>Subject:</strong> {m.subject}
      </p>
      <MailFrame html={previewHtml(m.html)} title={preview.name} />
      <pre
        style={{
          font: `13px/1.5 ${MONO}`,
          whiteSpace: 'pre-wrap',
          wordBreak: 'break-word',
          margin: '16px',
        }}
      >
        {m.text}
      </pre>
    </main>
  );
}
