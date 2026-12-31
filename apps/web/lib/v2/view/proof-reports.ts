/**
 * The reports list and the proof report's page as data (issue #647): the proof reports of an
 * account's sites, newest first, each with its site, period and the day it was made, and the audit
 * reports beside them. Pure over `ListedReport` rows, which `lib/v2/reports/proof-record.ts` fills from
 * an account's rows and `lib/fixtures/v2/proof.ts` for the previews.
 */
import type { SeatRole } from '../account/profile';
import { PROOF_LIST_COPY as COPY, PROOF_REPORT_COPY } from '../copy/proof-reports';
import { dayDate } from '../format';
import { count, plural } from '../words';
import { viewAt, type AccountDataset, type Viewer } from './account';
import { accountShellView, type ShellView } from './account-shell';
import type { HeadlineView } from './dashboard-pro';
import type { ProofFileView } from './proof-file';
import { proofFromRecord, type ProofRecord, type ProofReport } from './proof-from-record';

type Headline = Omit<HeadlineView, 'situation'> & { situation: string };

export type ListedReport = {
  id: string;
  host: string;
  madeAt: string;
  /** What "newest first" goes by, where it is not the day made: a proof report's end of period. */
  newestAt?: string;
} &
  /** A proof report is its page. */
  (| { kind: 'proof'; period: { from: string; to: string }; open: string }
    /** One full audit, on the day it ran. Null where it has no page, or no file: the row offers neither. */
    | { kind: 'audit'; auditedAt: string; open: string | null; pdf: string | null }
  );

export interface ProofListRowView {
  key: string;
  kind: ListedReport['kind'];
  report: string;
  host: string;
  period: string;
  made: string;
  /** Each is a link that works, or null, and then not drawn. */
  open: string | null;
  pdf: string | null;
  /** Names the row's controls apart for a screen reader. */
  context: string;
}

export interface ProofListView {
  shell: ShellView;
  headline: Headline;
  rows: ProofListRowView[];
  every: { label: string; href: string };
}

export interface ProofReportView {
  shell: ShellView;
  headline: Headline;
  report: ProofReport;
  /** Its PDF, made and shared from here; null where there is none and none can be made. */
  file: ProofFileView | null;
}

/** The reports page that makes reports and lists stored files, while the proof list is on. */
export const EVERY_REPORT_HREF = '/reports?view=files';

/** The frame of both pages, for the reader's own account and role. */
export function proofReportsShell(d: AccountDataset, viewer: Viewer, role: SeatRole): ShellView {
  return accountShellView(viewAt(d, viewer), 'Reports', { role });
}

const counted = (n: number, one: string, many: string) => `${count(n)} ${plural(n, one, many)}`;

function periodOf(r: ListedReport, zone: string): string {
  return r.kind === 'proof'
    ? `${dayDate(r.period.from, zone)} to ${dayDate(r.period.to, zone)}`
    : `One audit, ${dayDate(r.auditedAt, zone)}`;
}

/** `latest` is the newest proof report's record: the headline's subject, or null before the first. */
export function proofListView(
  reports: readonly ListedReport[],
  latest: ProofRecord | null,
  shell: ShellView,
  zone: string,
): ProofListView {
  const make = { label: COPY.make, href: EVERY_REPORT_HREF };
  const every = { label: COPY.every, href: EVERY_REPORT_HREF };
  const rows = [...reports]
    .sort((a, b) => Date.parse(b.newestAt ?? b.madeAt) - Date.parse(a.newestAt ?? a.madeAt))
    .map((r) => {
      const report = r.kind === 'proof' ? COPY.proof : COPY.audit;
      const made = dayDate(r.madeAt, zone);
      return {
        key: r.id,
        kind: r.kind,
        report,
        host: r.host,
        period: periodOf(r, zone),
        made,
        open: r.open,
        pdf: r.kind === 'audit' ? r.pdf : null,
        context: `the ${report.toLowerCase()} for ${r.host}, made ${made}`,
      };
    });
  if (latest === null) {
    return {
      shell,
      headline: {
        situation: 'proof-none',
        meta: COPY.page,
        title: COPY.none.title,
        // No button: a proof report is worked out from a month's checks, and no page makes one.
        lead: `${COPY.none.lead} ${COPY.none.first}`,
        actions: [],
        evidence: null,
      },
      rows,
      every,
    };
  }
  const p = proofFromRecord(latest);
  const grades = p.stands.rows.filter(
    (r) => r.label !== PROOF_REPORT_COPY.watched && r.value !== PROOF_REPORT_COPY.notGraded,
  ).length;
  const open = reports.find((r) => r.id === latest.id)?.open ?? null;
  const incidents = counted(p.incidents.length, 'incident', 'incidents');
  const fixes = `${counted(p.fixes.length, 'fix', 'fixes')} proven`;
  return {
    shell,
    headline: {
      situation: 'proof-ready',
      meta: COPY.page,
      title: `The ${p.name} proof report for ${p.host} is ready.`,
      lead: `It covers ${p.period}: ${counted(grades, 'grade', 'grades')}, ${
        latest.missedLooks === null
          ? `${fixes} and ${incidents}.`
          : `${fixes}, ${incidents} and what was watched.`
      }`,
      actions: [
        ...(open ? [{ label: `Open the ${p.name} report`, href: open, primary: true }] : []),
        { ...make, primary: open === null },
      ],
      evidence: null,
    },
    rows,
    every,
  };
}

/** One proof report's page: its headline with where the site stands beside it, then its sections. */
export function proofReportView(
  record: ProofRecord,
  shell: ShellView,
  file: ProofFileView | null = null,
): ProofReportView {
  const report = proofFromRecord(record);
  return {
    shell,
    report,
    file,
    headline: {
      situation: 'proof-report',
      meta: `${COPY.proof} · made ${report.made}`,
      title: report.title,
      lead: report.lead,
      actions: [{ label: PROOF_REPORT_COPY.back, href: '/reports', primary: false }],
      evidence: report.stands,
    },
  };
}
