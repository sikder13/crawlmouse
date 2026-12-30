/**
 * D-12 (QA's production walk): three fixes on one site read "Describe pages under /fruit-and-veg/ in
 * their schema.org markup", and only their templates told them apart.
 */
import { describe, expect, it } from 'vitest';
import type { Fix } from '@crawlmouse/types/v2';
import { fixture } from '../fixtures';
import { CHECKS } from '../recordings';
import { buildPublicSnapshot } from '../reports/build-snapshot';
import { titleAmong } from './fix-title';
import { resultView } from './result';
import { siteView } from './site';

const BAD_ACCOUNT = 'a0000000-0000-4000-8000-000000000001';
const OUTFITTER = '50000000-0000-4000-8000-000000000001';
const bad = fixture('bad-site');
const TITLE = 'Describe pages under /fruit-and-veg/ in their schema.org markup';

/** The fixture with fixes 4 and 7 (both open, /products/{slug}) given one title and two templates. */
function twins() {
  const d = structuredClone(bad);
  const [a, b] = ['0004', '0007'].map((n) => d.fixes.find((f) => f.id.endsWith(n))!);
  a!.title = TITLE;
  b!.title = TITLE;
  a!.template_key = '/fruit-and-veg/potatoes/{slug}';
  b!.template_key = '/fruit-and-veg/{slug}';
  return { d, a: a!, b: b! };
}

describe('titleAmong', () => {
  it('names the template of each fix whose title another fix of the site shares', () => {
    const { d, a, b } = twins();
    expect(titleAmong(a, d.fixes)).toBe(`${TITLE} · template /fruit-and-veg/potatoes/{slug}`);
    expect(titleAmong(b, d.fixes)).toBe(`${TITLE} · template /fruit-and-veg/{slug}`);
  });

  it('leaves a title alone that no other fix shares, or that another shares on the same template', () => {
    const { d, a, b } = twins();
    b.template_key = a.template_key;
    expect(titleAmong(a, d.fixes)).toBe(TITLE);
    const solo = bad.fixes.find((f) => f.id.endsWith('0008'))!;
    expect(titleAmong(solo, bad.fixes)).toBe(solo.title);
  });
});

describe('the site page’s fixes', () => {
  it('shows each of two same-titled fixes with its template (D-12)', () => {
    const { d } = twins();
    const view = siteView(d, { accountId: BAD_ACCOUNT, now: bad.as_of }, OUTFITTER, undefined, {
      allFixes: true,
    });
    const titles = view.fixes.rows.map((r) => r.title).filter((t) => t.startsWith(TITLE));
    expect(titles.sort()).toEqual([
      `${TITLE} · template /fruit-and-veg/potatoes/{slug}`,
      `${TITLE} · template /fruit-and-veg/{slug}`,
    ]);
  });
});

describe('the audit result’s fixes', () => {
  const PATHS = ['/products/{slug}', '/collections/{slug}', '/guides/{slug}'];
  /** The bad site's first audit with its first fixes given one title, each on a template of `paths`. */
  function titlesWith(paths: readonly string[]) {
    const d = structuredClone(bad);
    const rowsOf = () =>
      resultView(d, CHECKS.badFirstAudit, { map: null, plan: 'pro' }).fixes!.rows;
    const before = rowsOf();
    const single = before.filter((r) => r.count === 1).slice(0, paths.length);
    expect(single).toHaveLength(paths.length);
    single.forEach((r, i) => {
      const f = d.fixes.find((x) => x.id === r.key)!;
      f.title = TITLE;
      f.template_key = paths[i]!;
    });
    const titles = rowsOf().map((r) => r.title);
    return { before: before.map((r) => r.title), titles };
  }

  it('keeps a title no other fix of the audit has', () => {
    const { before } = titlesWith([]);
    expect(new Set(before).size).toBe(before.length);
    for (const t of before) expect(t).not.toContain('· template');
    expect(titlesWith([PATHS[0]!]).titles.filter((t) => t.startsWith(TITLE))).toEqual([TITLE]);
  });

  it.each([2, 3])('names the template of each of %i fixes with one title', (n) => {
    const { titles } = titlesWith(PATHS.slice(0, n));
    expect(titles.filter((t) => t.startsWith(TITLE)).sort()).toEqual(
      PATHS.slice(0, n)
        .map((p) => `${TITLE} · template ${p}`)
        .sort(),
    );
    expect(new Set(titles).size).toBe(titles.length);
  });
});

describe('the “If you fix one thing today” card’s title (issue #791)', () => {
  /** The bad site's fixes 2 and 7, each about a template; `a` is given the largest effect. */
  function audit(edit: (a: Fix, b: Fix) => void = () => {}) {
    const d = structuredClone(bad);
    const [a, b] = ['0002', '0007'].map((n) => d.fixes.find((f) => f.id.endsWith(n))!);
    a!.effect.ai_readability = 60;
    b!.template_key = '/collections/{slug}';
    edit(a!, b!);
    const view = resultView(d, CHECKS.badFirstAudit, {
      map: null,
      plan: 'pro',
      fixHref: (id) => `/fix/${id}`,
    });
    if (view.first.kind !== 'fix') throw new Error(`got ${view.first.kind}`);
    const row = view.fixes!.rows.find((r) => r.key === a!.id)!;
    return { d, a: a!, view, first: view.first, row };
  }
  const share = (a: Fix, b: Fix) => {
    a.title = TITLE;
    b.title = TITLE;
  };

  it('is the table row’s distinct title when another fix shares it', () => {
    const { a, first, row } = audit(share);
    expect(first.href).toBe(`/fix/${a.id}`);
    expect(first.cardTitle).toBe(`${TITLE} · template /products/{slug}`);
    expect(first.cardTitle).toBe(row.title);
  });

  it('is the plain title, as in the table row, when no other fix shares it', () => {
    const { a, first, row } = audit();
    expect(first.href).toBe(`/fix/${a.id}`);
    expect(first.cardTitle).toBe(a.title);
    expect(first.cardTitle).toBe(row.title);
  });

  it('changes neither the recommended fix nor anything else the card, verdict and grades say', () => {
    const unique = audit((a) => (a.title = TITLE));
    const shared = audit(share);
    expect({ ...shared.first, cardTitle: null }).toEqual({ ...unique.first, cardTitle: null });
    expect(shared.view.triage).toEqual(unique.view.triage);
    expect(shared.view.grades).toEqual(unique.view.grades);
    expect(shared.view.decision).toEqual(unique.view.decision);
  });

  it('leaves the verdict a public report stores as it was', () => {
    const { d } = audit(share);
    const snapshot = buildPublicSnapshot(d, CHECKS.badFirstAudit, bad.as_of);
    expect(snapshot.share!.verdict).toBe(`The most important confirmed finding: ${TITLE}`);
  });
});
