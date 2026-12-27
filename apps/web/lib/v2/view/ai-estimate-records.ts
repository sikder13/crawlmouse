/**
 * Test records for the AI readability estimate (issue #594): the grade parts, ranges, reasons, text
 * shares and measured-page counts three stored checks hold. `graded_pages` is not from those
 * records: it is a round figure, here only to give the "N of M" sentence an M. An undecided Signals
 * carries the engine's evidence for schema.org, with the owner's example counts: 11 of 484 pages.
 */
import type { Check, FixtureDataset, WithheldReason } from '@crawlmouse/types/v2';
import type { FixtureName } from '../fixtures';
import { edited } from './segment/test-helpers';

type Ai = NonNullable<Check['ai_readability']>;
type WithoutJs = NonNullable<Check['without_js']>;
export type EstimateRecord = Pick<Check, 'ai_readability' | 'without_js' | 'signals'>;

const schemaOrg = (decided: boolean): Check['signals'][number] => ({
  signal: 'schema_org',
  state: decided ? 'not_detected' : 'indeterminate',
  counts_toward_grade: true,
  recommendation_class: 'best_practice',
  evidence: decided
    ? 'No JSON-LD on any of the 484 graded pages.'
    : 'No JSON-LD on the 473 graded pages read; 11 not read.',
});

export const GRADED_PAGES = 480;

interface Parts {
  access?: number | null;
  readable: number | { min: number; max: number };
  signals: number | { min: number; max: number };
  reasons: WithheldReason[];
  share: number;
  measured: number;
}

const part = (v: number | { min: number; max: number }) =>
  typeof v === 'number' ? { score: v, range: null } : { score: null, range: v };

export function estimateRecord(p: Parts): EstimateRecord {
  const access = p.access === undefined ? 40 : p.access;
  const accessRange = access === null ? { min: 0, max: 40 } : null;
  return {
    ai_readability: {
      withheld: true,
      withheld_reasons: p.reasons,
      total: null,
      grade: null,
      components: {
        access: { score: access, max: 40, heuristic: false, range: accessRange },
        readable: { ...part(p.readable), max: 30, heuristic: false },
        quotable: { score: null, max: 20, heuristic: true, range: { min: 0, max: 20 } },
        signals: { ...part(p.signals), max: 10, heuristic: false },
      },
      access_range: accessRange,
      scored_from_fewer_crawlers: null,
      total_from: { access: 40, readable: 30, signals: 10 },
    } as Ai,
    without_js: {
      site_text_share: p.share,
      readable: {
        measured_pages: p.measured,
        graded_pages: GRADED_PAGES,
        groups_measured: 1,
        groups_total: 1,
        covered_pages: p.measured,
        below_floor: { coverage: true, renders: false, large_group: false },
        large_groups: [],
      },
    } as unknown as WithoutJs,
    signals: [schemaOrg(typeof p.signals === 'number')],
  };
}

const MDN: Parts = {
  readable: 30,
  signals: { min: 0, max: 5 },
  reasons: ['signals_unmeasured'],
  share: 1,
  measured: 25,
};
const ANGULAR: Parts = {
  readable: { min: 16.36, max: 28.84 },
  signals: 0,
  reasons: ['readable_unmeasured'],
  share: 0.9064745869831186,
  measured: 23,
};
const VISIT_DENMARK: Parts = {
  readable: { min: 0.14, max: 29.18 },
  signals: 5,
  reasons: ['readable_unmeasured'],
  share: 0.14683922605094685,
  measured: 14,
};
export const PARTS = { MDN, ANGULAR, VISIT_DENMARK };

/** Fixture `name`'s first audit with the grade parts of `p`, its other records left as they are. */
export function editedWithEstimate(
  name: FixtureName,
  p: Parts = ANGULAR,
  edit: (c: Check, d: FixtureDataset) => void = () => {},
) {
  const r = estimateRecord(p);
  return edited(name, (c, d) => {
    c.ai_readability = r.ai_readability;
    c.without_js = { ...c.without_js!, ...r.without_js! };
    c.signals = [...c.signals.filter((s) => s.signal !== 'schema_org'), ...r.signals];
    edit(c, d);
  });
}
