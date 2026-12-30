/**
 * The proof reports' fixture (issue #647): example-outfitter.com's December, and the list it is in.
 * The grades, their first day, the days watched, the pages and the counts are the board's. The issue
 * quotes no fix or incident row and no other listed report, so those are stand-ins, as are the
 * scores between the first audit and the last. The times are on the clock of the previews' account
 * (Indiana, EST); each page prints them in its own account's zone. A period starts at its first
 * day's look, not at midnight, so that it starts on that date in the zones west of Indiana too.
 */
import type { ProofRecord } from '../../v2/view/proof-from-record';
import type { ListedReport } from '../../v2/view/proof-reports';

/** The December report's id: not a record's, so no stored report can answer to it. */
export const DECEMBER_PROOF_ID = 'example-outfitter-december';

const audit = (
  at: string,
  seo: readonly [string, number],
  ai: readonly [string, number],
): ProofRecord['audits'][number] => ({
  at,
  technicalSeo: { letter: seo[0], score: seo[1] },
  aiReadability: { letter: ai[0], score: ai[1] },
});

const DECEMBER: Omit<ProofRecord, 'zone'> = {
  id: DECEMBER_PROOF_ID,
  host: 'example-outfitter.com',
  period: { from: '2026-12-01T06:00:00-05:00', to: '2026-12-28T08:00:00-05:00' },
  madeAt: '2026-12-28T08:00:00-05:00',
  audits: [
    audit('2026-11-30T06:00:00-05:00', ['B', 74], ['B-', 70.2]),
    audit('2026-12-07T06:00:00-05:00', ['B', 76.4], ['B', 75.1]),
    audit('2026-12-14T06:00:00-05:00', ['B+', 80.9], ['B', 77.6]),
    audit('2026-12-17T14:00:00-05:00', ['B+', 82.3], ['B+', 82.8]),
    audit('2026-12-21T06:00:00-05:00', ['A-', 86.7], ['A-', 85.9]),
    audit('2026-12-28T06:00:00-05:00', ['A-', 88.1], ['A-', 87.2]),
  ],
  missedLooks: ['2026-12-25T06:00:00-05:00'],
  pages: { watched: 25, total: 214 },
  originals: [
    {
      fix: 'fix-1',
      title: 'Put product text in the page’s HTML',
      at: '2026-11-30T06:00:00-05:00',
      measured: '38 words without JavaScript',
    },
    {
      fix: 'fix-2',
      title: 'Link to the pages nothing links to',
      at: '2026-11-30T06:00:00-05:00',
      measured: '17 pages with no link',
    },
    {
      fix: 'fix-3',
      title: 'Give each collection page its own title',
      at: '2026-12-07T06:00:00-05:00',
      measured: '12 pages share a title',
    },
  ],
  rechecks: [
    {
      fix: 'fix-1',
      at: '2026-12-17T14:00:00-05:00',
      resolved: true,
      measured: '412 words without JavaScript',
    },
    {
      fix: 'fix-2',
      at: '2026-12-14T06:00:00-05:00',
      resolved: true,
      measured: 'Every page has a link',
    },
    {
      fix: 'fix-3',
      at: '2026-12-21T06:00:00-05:00',
      resolved: true,
      measured: 'Every title is its own',
    },
  ],
  events: [
    {
      kind: 'incident',
      incident: 'incident-1',
      at: '2026-12-09T06:00:00-05:00',
      short: 'PerplexityBot blocked',
      what: 'PerplexityBot was blocked by robots.txt on 25 of 25 watched pages.',
      verdicts: ['disallowed_by_robots'],
    },
    { kind: 'recovery', incident: 'incident-1', at: '2026-12-11T06:00:00-05:00' },
    {
      kind: 'incident',
      incident: 'incident-2',
      at: '2026-12-27T21:40:00-05:00',
      short: 'OAI-SearchBot and ChatGPT-User blocked',
      what: 'OAI-SearchBot and ChatGPT-User were blocked by robots.txt on 25 of 25 watched pages.',
      verdicts: ['disallowed_by_robots'],
    },
  ],
};

/** A first month: one full audit on its last day, so nothing to compare, and nothing yet to prove. */
const november = (
  id: string,
  host: string,
  total: number,
  audited: ProofRecord['audits'][number],
  madeAt: string,
): Omit<ProofRecord, 'zone'> => ({
  id,
  host,
  period: { from: '2026-11-01T06:00:00-05:00', to: '2026-11-30T08:00:00-05:00' },
  madeAt,
  audits: [audited],
  missedLooks: [],
  pages: { watched: 25, total },
  originals: [],
  rechecks: [],
  events: [],
});

const PROOFS: readonly Omit<ProofRecord, 'zone'>[] = [
  // Its audit is the one December is compared with.
  november(
    'example-outfitter-november',
    DECEMBER.host,
    DECEMBER.pages!.total,
    DECEMBER.audits[0]!,
    '2026-11-30T08:00:00-05:00',
  ),
  DECEMBER,
  november(
    'example-dental-november',
    'example-dental.com',
    48,
    audit('2026-11-30T06:00:00-05:00', ['B', 76.2], ['B-', 71.4]),
    '2026-12-01T08:00:00-05:00',
  ),
];

/** A listed proof report's record, for an account in `zone`; null for any other id. */
export function exampleProof(id: string, zone: string): ProofRecord | null {
  const record = PROOFS.find((r) => r.id === id);
  return record ? { ...record, zone } : null;
}

/** The December record of an account in `zone`. */
export const decemberProof = (zone: string): ProofRecord => ({ ...DECEMBER, zone });

export const LISTED_REPORTS: readonly ListedReport[] = [
  {
    id: 'example-bakery-audit',
    kind: 'audit',
    host: 'example-bakery.com',
    auditedAt: '2026-12-14T06:00:00-05:00',
    madeAt: '2026-12-15T09:00:00-05:00',
    // A fixture has no audit page and no file, so its row offers neither.
    open: null,
    pdf: null,
  },
  ...PROOFS.map(({ id, host, period, madeAt }) => ({
    id,
    kind: 'proof' as const,
    host,
    period,
    madeAt,
    open: `/reports/${id}`,
  })),
];
