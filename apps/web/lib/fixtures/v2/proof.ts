/**
 * The proof reports' fixture (issue #647): example-outfitter.com's December, and the list it is in.
 * The grades, their first day, the days watched, the pages and the counts are the board's. The issue
 * quotes no fix or incident row and no other listed report, so those are stand-ins, as are the
 * scores between the first audit and the last.
 */
import type { ProofRecord } from '../../v2/view/proof-from-record';
import type { ListedReport } from '../../v2/view/proof-reports';

export const PROOF_ZONE = 'UTC';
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

export const DECEMBER_PROOF: ProofRecord = {
  id: DECEMBER_PROOF_ID,
  host: 'example-outfitter.com',
  zone: PROOF_ZONE,
  period: { from: '2026-12-01T00:00:00.000Z', to: '2026-12-28T08:00:00.000Z' },
  madeAt: '2026-12-28T08:00:00.000Z',
  audits: [
    audit('2026-11-30T06:00:00.000Z', ['B', 74], ['B-', 70.2]),
    audit('2026-12-07T06:00:00.000Z', ['B', 76.4], ['B', 75.1]),
    audit('2026-12-14T06:00:00.000Z', ['B+', 80.9], ['B', 77.6]),
    audit('2026-12-17T14:00:00.000Z', ['B+', 82.3], ['B+', 82.8]),
    audit('2026-12-21T06:00:00.000Z', ['A-', 86.7], ['A-', 85.9]),
    audit('2026-12-28T06:00:00.000Z', ['A-', 88.1], ['A-', 87.2]),
  ],
  missedLooks: ['2026-12-25T06:00:00.000Z'],
  pages: { watched: 25, total: 214 },
  originals: [
    {
      fix: 'fix-1',
      title: 'Put product text in the page’s HTML',
      at: '2026-11-30T06:00:00.000Z',
      measured: '38 words without JavaScript',
    },
    {
      fix: 'fix-2',
      title: 'Link to the pages nothing links to',
      at: '2026-11-30T06:00:00.000Z',
      measured: '17 pages with no link',
    },
    {
      fix: 'fix-3',
      title: 'Give each collection page its own title',
      at: '2026-12-07T06:00:00.000Z',
      measured: '12 pages share a title',
    },
  ],
  rechecks: [
    {
      fix: 'fix-1',
      at: '2026-12-17T14:00:00.000Z',
      resolved: true,
      measured: '412 words without JavaScript',
    },
    {
      fix: 'fix-2',
      at: '2026-12-14T06:00:00.000Z',
      resolved: true,
      measured: 'Every page has a link',
    },
    {
      fix: 'fix-3',
      at: '2026-12-21T06:00:00.000Z',
      resolved: true,
      measured: 'Every title is its own',
    },
  ],
  events: [
    {
      kind: 'incident',
      incident: 'incident-1',
      at: '2026-12-09T06:00:00.000Z',
      what: 'PerplexityBot was blocked by robots.txt on 25 of 25 watched pages.',
      verdicts: ['disallowed_by_robots'],
    },
    { kind: 'recovery', incident: 'incident-1', at: '2026-12-11T06:00:00.000Z' },
    {
      kind: 'incident',
      incident: 'incident-2',
      at: '2026-12-27T21:40:00.000Z',
      what: 'OAI-SearchBot and ChatGPT-User were blocked by robots.txt on 25 of 25 watched pages.',
      verdicts: ['disallowed_by_robots'],
    },
  ],
};

export const LISTED_REPORTS: readonly ListedReport[] = [
  {
    id: 'example-bakery-audit',
    kind: 'audit',
    host: 'example-bakery.com',
    auditedAt: '2026-12-14T06:00:00.000Z',
    madeAt: '2026-12-15T09:00:00.000Z',
    open: null,
    pdf: null,
  },
  {
    id: 'example-outfitter-november',
    kind: 'proof',
    host: 'example-outfitter.com',
    period: { from: '2026-11-01T00:00:00.000Z', to: '2026-11-30T08:00:00.000Z' },
    madeAt: '2026-11-30T08:00:00.000Z',
    open: null,
    pdf: null,
  },
  {
    id: DECEMBER_PROOF_ID,
    kind: 'proof',
    host: DECEMBER_PROOF.host,
    period: DECEMBER_PROOF.period,
    madeAt: DECEMBER_PROOF.madeAt,
    open: `/reports/${DECEMBER_PROOF_ID}`,
    // No file is made from a fixture.
    pdf: null,
  },
  {
    id: 'example-dental-november',
    kind: 'proof',
    host: 'example-dental.com',
    period: { from: '2026-11-01T00:00:00.000Z', to: '2026-11-30T08:00:00.000Z' },
    madeAt: '2026-12-01T08:00:00.000Z',
    open: null,
    pdf: null,
  },
];
