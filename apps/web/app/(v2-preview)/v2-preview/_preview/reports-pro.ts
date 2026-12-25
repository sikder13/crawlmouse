/**
 * The Pro Reports page's preview states (v2-reports.html's frames), from the bad-site fixture:
 * the weekly PDF the day it was made ("made", Fri 30 Oct 09:00 EDT), a fix proven once that PDF is
 * a day old ("proof", Sat 31 Oct 08:00 EDT), and before any site is added ("empty").
 */
import { fixture } from '../../../../lib/v2/fixtures';
import { REPORTS_COPY } from '../../../../lib/v2/copy/reports';
import { proReportsView, type ProReportsView } from '../../../../lib/v2/view/reports-pro';

const BAD_ACCOUNT = 'a0000000-0000-4000-8000-000000000001';

export type ProReportsState = 'made' | 'proof' | 'empty';

const AT: Record<ProReportsState, string> = {
  made: '2026-10-30T13:00:00Z',
  proof: '2026-10-31T12:00:00Z',
  empty: '2026-10-25T02:31:00Z',
};

export function proReportsPreview(
  state: ProReportsState,
  base: string,
  site?: string,
): ProReportsView {
  const d = structuredClone(fixture('bad-site'));
  if (state === 'empty') {
    d.accounts[0]!.state_history[0]!.since = '2026-10-25T02:30:00Z';
    d.seats[0]!.accepted_at = '2026-10-25T02:30:00Z';
  }
  return proReportsView(d, { accountId: BAD_ACCOUNT, now: AT[state] }, { site }, base);
}

/** A share link as long as a real one. Its token is made up, and opens nothing. */
const PREVIEW_SHARE_URL = 'https://crawlmouse.com/s/preview-only-not-a-real-share-token-0000000';

/** The "made" state with a share link just made for the newest report, its address shown to copy. */
export function proReportsSharePreview(base: string): ProReportsView {
  const v = proReportsPreview('made', base);
  const rows = v.made.rows.map((r, i) =>
    i === 0 ? { ...r, madeLink: { label: REPORTS_COPY.madeLink, url: PREVIEW_SHARE_URL } } : r,
  );
  return { ...v, made: { ...v.made, rows } };
}
