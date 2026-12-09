import { describe, expect, it } from 'vitest';
import { fixture, FIXTURE_NAMES, findCheck, type FixtureName } from '../fixtures';
import { freeFixes } from '../view/free-fixes';
import { points } from '../view/result';
import { effortText } from '../view/segment/fixes';
import { FIRST_AUDIT } from '../view/segment/test-helpers';
import { buildPublicSnapshot } from './build-snapshot';
import { isV2Snapshot, PublicSnapshotV2Schema } from './snapshot';
import { packetText, strings } from './test-helpers';

const MINTED = '2026-11-12T18:00:00.000Z';

describe.each(FIXTURE_NAMES)('buildPublicSnapshot on %s', (name: FixtureName) => {
  const d = fixture(name);
  const checkId = FIRST_AUDIT[name];
  const snapshot = buildPublicSnapshot(d, checkId, MINTED);

  it('is a v2 snapshot the schema accepts, stamped with the check and the mint', () => {
    expect(isV2Snapshot(snapshot)).toBe(true);
    expect(snapshot.checkedAt).toBe(findCheck(d, checkId).finished_at);
    expect(snapshot.mintedAt).toBe(MINTED);
  });

  it('is a pure function of the check: the same input gives the same snapshot', () => {
    expect(buildPublicSnapshot(structuredClone(d), checkId, MINTED)).toEqual(snapshot);
  });

  it('lists every crawler the check measured, in its order', () => {
    expect(snapshot.crawlers.map((c) => c.ua)).toEqual(
      findCheck(d, checkId).crawlers.map((c) => c.ua),
    );
  });

  it('shows the titles of the fixes Free opens, in order, and no other fix', () => {
    const free = freeFixes(d, findCheck(d, checkId)).map((f) => f.title);
    expect(snapshot.topFixes.map((f) => f.title)).toEqual(free);
  });

  it('carries each open fix’s effort in words, as the fix page states it, or null', () => {
    const free = freeFixes(d, findCheck(d, checkId));
    expect(snapshot.topFixes.map((f) => f.effort)).toEqual(free.map((f) => effortText(f)));
  });

  it('carries no part of any packet: no body, command or check text', () => {
    if (d.fixes.some((f) => f.packet !== null)) expect(packetText(d).length).toBeGreaterThan(0);
    const shown = strings(snapshot);
    for (const text of packetText(d))
      for (const s of shown) expect(s.includes(text), `"${text}" in "${s}"`).toBe(false);
  });
});

describe('the walk the packet test relies on', () => {
  it('finds a packet command planted in a snapshot', () => {
    const d = fixture('bad-site');
    const snapshot = buildPublicSnapshot(d, FIRST_AUDIT['bad-site'], MINTED);
    const command = packetText(d).find((s) => s.startsWith('curl'));
    expect(command).toBeDefined();
    const planted = { ...snapshot, headline: `${snapshot.headline} ${command}` };
    expect(strings(planted).some((s) => s.includes(command!))).toBe(true);
  });
});

describe('isV2Snapshot', () => {
  it('refuses a v1 snapshot, a v2 one with a field added, and nothing', () => {
    const v2 = buildPublicSnapshot(fixture('bad-site'), FIRST_AUDIT['bad-site'], MINTED);
    expect(isV2Snapshot({ ...v2, packet: 'x' })).toBe(false);
    expect(isV2Snapshot({ ...v2, version: 1 })).toBe(false);
    expect(isV2Snapshot({ grade: 'B', score: 79, sections: [] })).toBe(false);
    expect(isV2Snapshot(null)).toBe(false);
    expect(PublicSnapshotV2Schema.safeParse(v2).success).toBe(true);
  });

  it('accepts a snapshot minted before fixes carried an effort (§5: a stored report still renders)', () => {
    const v2 = buildPublicSnapshot(fixture('bad-site'), FIRST_AUDIT['bad-site'], MINTED);
    const before = { ...v2, topFixes: v2.topFixes.map(({ effort: _e, ...f }) => f) };
    expect(isV2Snapshot(before)).toBe(true);
    expect(isV2Snapshot({ ...v2, topFixes: v2.topFixes.map((f) => ({ ...f, effort: '' })) })).toBe(
      false,
    );
  });
});

// CTO note 083: production's mint answered 500 for every check whose fixes Free opens held a content
// fix whose AI effect is not measured yet (fixme.lab's missing_author_date). The audit's fixes table
// gives such a fix no figure (points ''), and the snapshot refused an empty one, so the build threw
// before any insert. The snapshot now carries the fix as the table shows it.
describe('buildPublicSnapshot, a free fix with no figure', () => {
  const name: FixtureName = FIXTURE_NAMES[0]!;
  const d = structuredClone(fixture(name));
  const checkId = FIRST_AUDIT[name];
  const check = findCheck(d, checkId);
  const first = freeFixes(d, check)[0]!;
  const fix = d.fixes.find((f) => f.id === first.id)!;
  fix.section = 'content';
  fix.effect = {
    ...fix.effect,
    technical_seo: 0,
    ai_readability: null,
    ai_readability_pending_on: ['check_not_scored', 'quotable_unmeasured'],
  };

  it('is the fix the table shows with no figure', () => {
    expect(points(fix, d.fixes)).toBe('');
  });

  it('builds, and carries the fix with its empty figure, as the table does', () => {
    const snapshot = buildPublicSnapshot(d, checkId, MINTED);
    expect(isV2Snapshot(snapshot)).toBe(true);
    expect(snapshot.topFixes[0]).toMatchObject({ title: first.title, points: '' });
  });
});
