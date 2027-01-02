/**
 * The PDF of a proof report, as the account's records hold it and as its page offers it (issue #647).
 *
 * A proof report is worked out each time it is opened; its PDF is a stored report file, made, listed,
 * downloaded and shared as an audit's PDF is. The database keeps it under the kind `proof_report`
 * (20261229000007), which the type contract does not name, so these rows stay out of the contract's
 * `reports` and are read beside them (`ProofFilesHeld`).
 */
import { ReportSchema, instant, type Report, type SeatRole } from '@crawlmouse/types/v2';
import { roleMay } from '../agency/guard';
import { PROOF_FILE_COPY as COPY } from '../copy/proof-reports';
import { dayDateTime } from '../format';
import type { ProofMonth } from '../reports/proof-record';
import { viewAt, type AccountDataset, type Viewer } from './account';
import { action, type ActionView } from './account-actions';
import { reportsView, type MadeRowView } from './reports';

/** A stored report's row whose file is a proof report's PDF. */
export type ProofFile = Omit<Report, 'kind'> & { kind: 'proof_report' };

/** Beside an account dataset: the PDFs made of its sites' proof reports. */
export interface ProofFilesHeld {
  proofFiles?: readonly ProofFile[];
}

/** A `proof_report` row, held to the contract's rules for a report. */
export function proofFileFrom(row: Record<string, unknown>): ProofFile {
  // The contract names no such kind, and its rules for one with no public address are an audit's.
  return { ...ReportSchema.parse({ ...row, kind: 'audit_pdf' }), kind: 'proof_report' };
}

export interface ProofFileView {
  title: string;
  /** What the PDF is for, or when the one offered was made. */
  note: string;
  actions: ActionView[];
  linkUntil: string | null;
  madeLink: MadeRowView['madeLink'];
}

/**
 * The page's own card: the month's newest stored PDF with the actions its row under "Reports made" has,
 * and making one. A file is of this month when a check it covers is: each covers its month's checks.
 * Null where there is nothing to offer: a month with no full audit has none a file could name.
 */
export function proofFileView(
  d: AccountDataset,
  viewer: Viewer,
  month: Pick<ProofMonth, 'site' | 'month' | 'checks'>,
  side: { role: SeatRole; madeLink?: { reportId: string; url: string } | null },
): ProofFileView | null {
  const v = viewAt(d, viewer);
  const checks = new Set(month.checks.map((c) => c.id));
  const file = v.proofFiles
    .filter(
      (f) =>
        f.site_id === month.site.id &&
        // The size is written when the file is stored, and not before.
        f.byte_count !== null &&
        f.covers_check_ids.some((id) => checks.has(id)),
    )
    .sort((a, b) => instant(b.created_at) - instant(a.created_at))[0];
  const row =
    file && reportsView(d, viewer, {}, '/reports', side).made.rows.find((r) => r.key === file.id);
  const make =
    v.gates.exports && roleMay(side.role, 'export_report') && checks.size > 0
      ? {
          ...action(
            'reports',
            row ? COPY.makeNew : COPY.make,
            {},
            { fields: { kind: 'proof_report', siteId: month.site.id, month: month.month } },
          ),
          pending: COPY.making,
        }
      : null;
  if (!row && !make) return null;
  return {
    title: COPY.title,
    note: file ? COPY.made(dayDateTime(file.created_at, v.account.timezone)) : COPY.none,
    // The row's Open leads to this page.
    actions: [
      ...(row?.actions ?? []).filter((a) => a.route !== '/reports/[id]'),
      ...(make ? [make] : []),
    ],
    linkUntil: row?.linkUntil ?? null,
    madeLink: row?.madeLink ?? null,
  };
}
