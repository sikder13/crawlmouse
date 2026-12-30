import { describe, expect, it } from 'vitest';
import {
  buildFiveParts,
  FIVE_PARTS,
  fivePartLines,
  FivePartsSchema,
  howSeen,
  MANUAL_LOOK_SEEN,
  PART_MAX_BYTES,
  type FiveParts,
} from './five-parts';

const parts: FiveParts = {
  what_changed: 'OAI-SearchBot is refused with a 403',
  where: '/products/* and 2 other templates',
  likely_cause: 'A firewall rule added at 21:30',
  next_step: 'Allow OAI-SearchBot in the firewall',
  what_tested: '8 pages, each read as OAI-SearchBot and as a browser',
};

describe('the five parts', () => {
  it('are the five approved keys, in order', () => {
    expect([...FIVE_PARTS]).toEqual([
      'what_changed',
      'where',
      'likely_cause',
      'next_step',
      'what_tested',
    ]);
    expect(FivePartsSchema.parse(parts)).toEqual(parts);
    expect(buildFiveParts(parts)).toEqual(parts);
  });

  it.each(FIVE_PARTS)('fail without %s, and with it empty or blank', (key) => {
    const missing: Partial<FiveParts> = { ...parts };
    delete missing[key];
    expect(FivePartsSchema.safeParse(missing).success).toBe(false);
    expect(() => buildFiveParts(missing as FiveParts)).toThrow();
    expect(() => buildFiveParts({ ...parts, [key]: '' })).toThrow();
    expect(() => buildFiveParts({ ...parts, [key]: '  \n ' })).toThrow();
  });

  // Any key that is not one of the five is refused, so the spelling of an older key does not matter.
  it.each([
    'what',
    'cause',
    'fix',
    'how_seen',
    'how_it_was_seen',
    'source',
    'tested',
    'whatChanged',
  ])('fail with the key %s, beside the five or in place of one', (old) => {
    expect(FivePartsSchema.safeParse({ ...parts, [old]: 'x' }).success).toBe(false);
    expect(() => buildFiveParts({ ...parts, [old]: 'x' } as FiveParts)).toThrow();
    const { what_changed, ...rest } = parts;
    expect(FivePartsSchema.safeParse({ ...rest, [old]: what_changed }).success).toBe(false);
  });

  it('cuts a long part to its budget and drops a lone surrogate, so the row can be stored', () => {
    const built = buildFiveParts({
      ...parts,
      where: `  ${'é'.repeat(2000)}`,
      what_tested: 'a\ud800b',
    });
    expect(new TextEncoder().encode(built.where).length).toBeLessThanOrEqual(PART_MAX_BYTES);
    expect(built.where.startsWith('é')).toBe(true);
    expect(built.what_tested).not.toContain('\ud800');
  });
});

describe('how it was seen', () => {
  it.each([
    ['full_audit', 'Full audit'],
    ['daily_look', 'Daily watch'],
    ['hourly_robots_read', 'Hourly robots.txt read'],
    ['deploy_look', 'Deploy check'],
    ['rival_look', 'Competitor check'],
    ['fix_retest', 'Fix retest'],
    ['manual_look', MANUAL_LOOK_SEEN],
  ])('is the source in words: %s', (source, label) => {
    expect(howSeen({ source })).toBe(label);
    expect(fivePartLines(parts, source).at(-1)).toEqual({ label: 'How it was seen', text: label });
  });

  it('is null when the row does not say, and for a value with no label', () => {
    expect(howSeen({ source: null })).toBeNull();
    expect(howSeen({})).toBeNull();
    for (const source of ['', '  ', 'weekly_look', 'Full audit', 'constructor', '__proto__']) {
      expect(howSeen({ source }), source).toBeNull();
    }
  });

  it('follows the five labelled lines, and is left out when unknown', () => {
    const labels = (source: string | null) => fivePartLines(parts, source).map((l) => l.label);
    const five = ['What changed', 'Where', 'Likely cause', 'One next step', 'What we tested'];
    expect(labels('daily_look')).toEqual([...five, 'How it was seen']);
    expect(labels(null)).toEqual(five);
    expect(labels('weekly_look')).toEqual(five);
    expect(fivePartLines(parts, null).map((l) => l.text)).toEqual(FIVE_PARTS.map((k) => parts[k]));
  });
});
