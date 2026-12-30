import { describe, it, expect } from 'vitest';
import type { ConfidenceBand, FixDiagnosis, FreeFix, ProjectedGrade } from '@crawlmouse/types';
import {
  actionPacketClipboardText,
  estimateBasisText,
  gaugeDashoffset,
  gaugeTier,
  gradeGap,
  informationalFindings,
  lockedCureCount,
  relativeImpactLabel,
  severityLabel,
  sortedLedger,
} from './result-logic';
import { estimateFixture, freeFixture } from './__fixtures__/client-audit-v2';
import { BENGALI_ENCODED_URL } from '@/lib/__fixtures__/spec041-fixtures';

const dx = (id: string, marginalDelta: number): FixDiagnosis => ({
  id,
  category: 'orphan',
  targetUrl: `https://x.example/${id}`,
  targetTitle: id,
  marginalDelta,
  effort: 'low',
  rationale: 'r',
});

describe('result-logic', () => {
  it('sortedLedger orders by marginalDelta desc without mutating', () => {
    const input = [dx('a', 2), dx('b', 9), dx('c', 5)];
    expect(sortedLedger(input).map((d) => d.id)).toEqual(['b', 'c', 'a']);
    expect(input.map((d) => d.id)).toEqual(['a', 'b', 'c']); // input untouched
  });

  it('relativeImpactLabel is a one-decimal relative gain (never rounded to +0, never a sum)', () => {
    expect(relativeImpactLabel(8.4)).toBe('+8.4 pts');
    expect(relativeImpactLabel(1.6)).toBe('+1.6 pts');
    expect(relativeImpactLabel(0.4)).toBe('+0.4 pts'); // U8: a sub-1 delta must not collapse to "+0 pts"
  });

  it('gradeGap exposes current, projected, and a non-negative score gain', () => {
    const pg = freeFixture.projectedGrade as ProjectedGrade;
    const gap = gradeGap(pg);
    expect(gap.current.grade).toBe('C');
    expect(gap.projected.grade).toBe('B+');
    expect(gap.scoreGain).toBe(pg.projected.score - pg.current.score);
  });

  it('severityLabel maps medium→Warning, minor→Info', () => {
    expect(severityLabel('critical')).toBe('Critical');
    expect(severityLabel('medium')).toBe('Warning');
    expect(severityLabel('minor')).toBe('Info');
  });

  it('informationalFindings keeps only the site-wide caveats', () => {
    expect(
      informationalFindings(freeFixture.findings)
        .map((f) => f.category)
        .sort(),
    ).toEqual(['incomplete_crawl', 'js_rendered']);
  });

  it('lockedCureCount = ledger minus the free fix when more cures exist', () => {
    const total = (freeFixture.projectedGrade as ProjectedGrade).ledger.length;
    expect(lockedCureCount(freeFixture)).toBe(total - 1);
  });

  it('estimateBasisText reads "N of ~M pages"', () => {
    expect(estimateBasisText(estimateFixture.confidenceBand as ConfidenceBand)).toBe(
      'based on 70 of ~500 pages',
    );
  });

  it('actionPacketClipboardText returns the exact packet body', () => {
    const body = (freeFixture.freeFix as FreeFix).prescription.actionPacket.body;
    expect(actionPacketClipboardText({ body })).toBe(body);
  });

  it('keeps the copy payload raw + valid — percent-encoded URLs are NEVER decoded (FIX 3b)', () => {
    // The <pre> a human reads is decoded (decodeActionPacketBodyForDisplay); the clipboard the machine
    // pastes must stay the exact body so the URLs remain valid + resolvable.
    const body = `Target page: ${BENGALI_ENCODED_URL}\n   URL: ${BENGALI_ENCODED_URL}`;
    expect(actionPacketClipboardText({ body })).toBe(body);
    expect(actionPacketClipboardText({ body })).toContain('%e0%a6');
  });
});

describe('gauge (D0)', () => {
  it('tiers + copy align to the grade letter (no bleed): A/B, C, D, F each correct', () => {
    expect(gaugeTier('A-')).toMatchObject({ tier: 'strong', arcClass: 'text-sage' });
    expect(gaugeTier('A-').headline).toBe('Strong internal linking');
    expect(gaugeTier('B').tier).toBe('strong');
    expect(gaugeTier('C')).toMatchObject({ tier: 'fair', arcClass: 'text-peach' });
    expect(gaugeTier('C').headline).toBe('Solid, with room to climb');
    expect(gaugeTier('D+')).toMatchObject({ tier: 'weak', arcClass: 'text-peach' });
    expect(gaugeTier('D+').headline).not.toContain('Solid'); // the bug: a D must not read "Solid"
    expect(gaugeTier('D+').headline).toContain('Room to improve');
    expect(gaugeTier('F')).toMatchObject({ tier: 'failing', arcClass: 'text-warning' });
    expect(gaugeTier('F').headline).toContain('fixable');
  });

  it('A/B share copy; C, D, F are each distinct (4 unique headlines across A–F)', () => {
    const heads = ['A', 'B', 'C', 'D', 'F'].map((g) => gaugeTier(g).headline);
    expect(new Set(heads).size).toBe(4);
  });

  it('frames low grades supportively, never humiliating', () => {
    expect(gaugeTier('F').headline.toLowerCase()).toContain('fixable');
    expect(gaugeTier('D').headline.toLowerCase()).not.toContain('bad');
    expect(gaugeTier('F').icon).not.toBe('');
  });

  it('gaugeDashoffset: 0→full ring, 100→0, 50→half, clamped', () => {
    expect(gaugeDashoffset(0, 100)).toBe(100);
    expect(gaugeDashoffset(100, 100)).toBe(0);
    expect(gaugeDashoffset(50, 100)).toBe(50);
    expect(gaugeDashoffset(150, 100)).toBe(0);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// GATE 4 / R1-NB2 — the rendered half of the same pin: the banner prints the CRAWLED count.
// ─────────────────────────────────────────────────────────────────────────────
describe('estimateBasisText — the number in the banner is the crawled count', () => {
  const band = (crawled: number, estimatedTotal: number | null) => ({
    pointEstimate: 81.39,
    grade: 'B',
    lower: 76,
    upper: 86,
    confidence: 'high' as const,
    basis: { crawled, estimatedTotal, method: 'sitemap' as const },
    isEstimate: true,
  });

  it('prints pages CRAWLED, on the shape where crawled and gradeable diverge', () => {
    // The measured 11-fetched / 3-gradeable blog. The banner must say 11: it says "based on", and 11
    // is what we based the read on. A silent swap to the graded population would make the sentence
    // describe a different set than the word does.
    expect(estimateBasisText(band(11, 40))).toBe('based on 11 of ~40 pages');
    expect(estimateBasisText(band(11, 40))).not.toContain('3');
  });

  it('groups the thousands of both counts', () => {
    expect(estimateBasisText(band(2000, 12901))).toBe('based on 2,000 of ~12,901 pages');
    expect(estimateBasisText(band(2000, null))).toBe('based on 2,000 pages');
  });

  it('drops the estimate half rather than inventing a total when the total is unknown', () => {
    expect(estimateBasisText(band(11, null))).toBe('based on 11 pages');
    expect(estimateBasisText(band(11, null))).not.toContain('~');
  });
});
