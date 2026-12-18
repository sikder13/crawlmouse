import { readFileSync } from 'node:fs';
import { expect, test } from './pw';
import { parseSteps, STEPS } from './lib/steps-md';

// expected-fail.json against STEPS.md. Pure: no browser, no server.
const EXPECTED: Record<string, string[]> = JSON.parse(
  readFileSync(new URL('./expected-fail.json', import.meta.url), 'utf8'),
);
const md = readFileSync(new URL('./STEPS.md', import.meta.url), 'utf8');
const dSteps = new Set([...md.matchAll(/\bD\.F-\d{3}\b/g)].map((m) => m[0]));
// Prettier pads table cells, so the pattern allows spaces around each id.
const index = new Set([...md.matchAll(/^\|\s*(F-\d{3})\s*\|/gm)].map((m) => m[1]));
// Known failures outside the register (U-1): K-nnn | steps | reason | issue.
const known = new Map(
  [...md.matchAll(/^\|\s*(K-\d{3})\s*\|([^|]*)\|([^|]*)\|([^|]*)\|\s*$/gm)].map((m) => [
    m[1]!,
    {
      steps: m[2]!.split(',').map((s) => s.trim()),
      reason: m[3]!.trim(),
      issue: m[4]!.trim(),
    },
  ]),
);

test('STEPS.md parses into the journey and smoke steps', () => {
  expect(STEPS.size).toBeGreaterThan(80);
  expect(STEPS.get('J0.9c')?.devices).toEqual(['desktop']);
  expect(STEPS.get('J0.3')?.writes).toBe(true);
  expect(STEPS.get('SMOKE.8')?.writes).toBe(false);
});

test('expected-fail.json names only steps STEPS.md lists', () => {
  expect(Object.keys(EXPECTED).filter((k) => !STEPS.has(k) && !dSteps.has(k))).toEqual([]);
});

test('each step lists only ids its STEPS.md row names', () => {
  const stray = Object.entries(EXPECTED).flatMap(([k, ids]) => {
    const row = STEPS.get(k);
    if (!row) return [];
    return ids.filter((f) => !row.listed.includes(f)).map((f) => `${k}: ${f}`);
  });
  expect(stray).toEqual([]);
});

test('a defect-named step lists exactly its own defect', () => {
  const wrong = Object.entries(EXPECTED).filter(
    ([k, ids]) => k.startsWith('D.') && (ids.length !== 1 || ids[0] !== k.slice(2)),
  );
  expect(wrong).toEqual([]);
});

test('every step that is not plainly "no" writes, J4 included', () => {
  expect(STEPS.get('J4')?.writes).toBe(true);
  expect(STEPS.get('J4.6')?.writes).toBe(true);
  expect(STEPS.get('J4.1')?.writes).toBe(true);
  expect(STEPS.get('J0.1')?.writes).toBe(false);
  expect(STEPS.get('D.F-010')?.writes).toBe(true);
});

test('a D step writes unless it is declared with exactly "no"', () => {
  for (const id of ['D.F-045', 'D.F-048', 'D.F-049', 'D.F-067', 'D.F-088']) {
    expect(STEPS.get(id)?.writes, id).toBe(false);
  }
  const list = 'D.F-001, D.F-002';
  const writes = (row: string) => parseSteps(`${list}\n${row}\n`).get('D.F-001')?.writes;
  expect(writes('| D.F-002 | no |'), 'an undeclared step').toBe(true);
  expect(writes('| D.F-001 | no |')).toBe(false);
  expect(writes('| D.F-001 | yes |')).toBe(true);
  expect(writes('| D.F-001 | no, it reads |'), 'anything but exactly no').toBe(true);
  for (const bad of ['| D.F-001 | maybe |', '| D.F-001 |  |', '| D.F-001 | no | extra |']) {
    expect(() => writes(bad), bad).toThrow(/neither yes nor no/);
  }
  for (const row of ['| D.F-999 | no |', '  | D.F-999 | no |']) {
    expect(() => parseSteps(`${list}\n${row}\n`), row).toThrow(/not a D step/);
  }
  expect(() => parseSteps(`${list}\n| D.F-001 | yes |\n| D.F-001 | no |\n`)).toThrow(/twice/);
});

test('the agency journeys AJ1–AJ3 are steps that write, with their devices (U-1)', () => {
  expect(STEPS.get('AJ1')).toMatchObject({ devices: ['desktop', 'phone'], writes: true });
  expect(STEPS.get('AJ2')).toMatchObject({ devices: ['desktop'], writes: true });
  expect(STEPS.get('AJ3')).toMatchObject({ devices: ['desktop', 'phone'], writes: true });
  // New ids: J3's steps keep theirs.
  expect(STEPS.get('J3.6')?.devices).toEqual(['desktop']);
});

test('expected-fail.json names only defects the index lists', () => {
  const ids = Object.values(EXPECTED).flat();
  expect(ids.length).toBeGreaterThan(0);
  expect(ids.filter((f) => !index.has(f) && !known.has(f))).toEqual([]);
});

test('each known failure names its steps, its reason and its issue, and agrees with expected-fail.json (U-1)', () => {
  expect([...known.keys()]).toEqual(['K-001', 'K-002']);
  for (const [id, k] of known) {
    expect(k.reason.length, `${id} has a reason`).toBeGreaterThan(20);
    expect(k.issue, `${id} names its issue`).toMatch(/#\d+/);
    for (const s of k.steps) {
      expect(STEPS.get(s)?.listed, `${s}'s row lists ${id}`).toContain(id);
      expect(EXPECTED[s], `expected-fail.json lists ${id} for ${s}`).toContain(id);
    }
  }
  // And back: a K id on a step is in that id's own row of the table.
  const stray = Object.entries(EXPECTED).flatMap(([s, ids]) =>
    ids
      .filter((f) => f.startsWith('K-') && !known.get(f)?.steps.includes(s))
      .map((f) => `${s}: ${f}`),
  );
  expect(stray).toEqual([]);
  // AJ3's brand check waits on the branding work; every AJ step is unrun on staging until a run deletes K-002.
  expect(EXPECTED['AJ3']).toEqual(['K-001', 'K-002']);
  expect(EXPECTED['AJ1']).toEqual(['K-002']);
  expect(EXPECTED['AJ2']).toEqual(['K-002']);
});
