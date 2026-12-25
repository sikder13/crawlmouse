'use client';

import { useRef, useState } from 'react';
import { REPORT_ACTIONS_COPY } from '../../../../lib/v2/copy/report-actions';
import { ACCOUNT_ACTIONS } from '../../../../lib/v2/view/account-actions';
import { Button } from '../../Button';
import { Dialog } from '../../Dialog';
import { CopyText } from '../segment/CopyText';
import { mintRefusal } from '../site/PublicLink';
import { useAuditPage, type KeptReport } from './AuditPage';
import { LockedExport } from './LockedExport';
import styles from './ReportActions.module.css';

const SHARE = REPORT_ACTIONS_COPY.share;
const PDF = REPORT_ACTIONS_COPY.pdf;

const postJson = (url: string, body: unknown) =>
  fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

const errorOf = async (res: Response): Promise<unknown> =>
  ((await res.json().catch(() => null)) as { error?: unknown } | null)?.error;

/** Share and Download PDF in the overview's header, on a live page of a kept audit only. */
export function ReportActions() {
  const page = useAuditPage();
  if (!page?.report) return null;
  return (
    <>
      <Share checkId={page.checkId} />
      {page.report.plan === 'free' ? (
        <LockedExport
          label={PDF.button}
          href={ACCOUNT_ACTIONS.plan.route}
          trigger="pdf_export"
          surface="result_header"
          variant="default"
        />
      ) : (
        <DownloadPdf checkId={page.checkId} siteId={page.report.siteId} />
      )}
    </>
  );
}

/**
 * Opens the share panel. A public link is made only by the panel's own button, which posts to the
 * guarded mint route; for a check that has a link the route answers that one.
 */
function Share({ checkId }: { checkId: string }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [slug, setSlug] = useState<string | null>(null);
  const [said, setSaid] = useState('');

  const create = async () => {
    setBusy(true);
    setSaid('');
    try {
      const res = await postJson('/api/reports/mint', { checkId });
      if (res.ok) {
        setSlug(((await res.json()) as { slug: string }).slug);
      } else {
        const code = await errorOf(res);
        setSaid(code === 'role_refused' ? SHARE.role : mintRefusal(code));
      }
    } catch {
      setSaid(mintRefusal(null));
    } finally {
      setBusy(false);
    }
  };

  const url = slug === null ? null : `${window.location.origin}/r/${slug}`;
  // S-13: a copy of the link by its owner is one `report_shared`, sent by the server.
  const copied = () =>
    void postJson(`/api/reports/${slug}/share-control`, { copied: true }).catch(() => undefined);

  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}>
        {SHARE.button}
      </Button>
      {open ? (
        <Dialog title={SHARE.title} onClose={() => setOpen(false)}>
          {url === null ? (
            <>
              <p>{SHARE.body}</p>
              <div>
                <Button busy={busy} disabled={busy} onClick={() => void create()}>
                  {busy ? SHARE.creating : SHARE.create}
                </Button>
              </div>
            </>
          ) : (
            <>
              <p>{SHARE.ready}</p>
              <code className={styles.url}>{url}</code>
              <div className={styles.row}>
                <CopyText text={url} variant="default" onCopied={copied}>
                  {SHARE.copy}
                </CopyText>
                <Button variant="quiet" size="sm" href={url}>
                  {SHARE.open}
                </Button>
              </div>
            </>
          )}
          <p role="status" className={styles.said}>
            {said}
          </p>
        </Dialog>
      ) : null}
    </>
  );
}

function pdfRefusal(code: unknown): string {
  if (code === 'auth_required') return PDF.signedOut;
  if (code === 'role_refused') return PDF.role;
  if (code === 'rate_limited') return PDF.capped;
  return PDF.failed;
}

/** Makes the audit's PDF and downloads it. A second press downloads the same file again. */
function DownloadPdf({ checkId, siteId }: { checkId: string } & Pick<KeptReport, 'siteId'>) {
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState('');
  const made = useRef<string | null>(null);

  const download = async () => {
    setBusy(true);
    setSaid('');
    try {
      if (made.current === null) {
        const res = await postJson(ACCOUNT_ACTIONS.reports.route, {
          kind: 'audit_pdf',
          siteId,
          checkId,
        });
        if (!res.ok) {
          setSaid(pdfRefusal(await errorOf(res)));
          return;
        }
        made.current = ((await res.json()) as { reportId: string }).reportId;
      }
      // Answered as an attachment, so the browser saves it and stays on this page.
      window.location.assign(`/api/report-files/${made.current}/download`);
      setSaid(PDF.started);
    } catch {
      setSaid(PDF.failed);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Button size="sm" busy={busy} disabled={busy} onClick={() => void download()}>
        {busy ? PDF.working : PDF.button}
      </Button>
      <span role="status" className={styles.said}>
        {said}
      </span>
    </>
  );
}
