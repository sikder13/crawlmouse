/**
 * S-07: which fixes may be recommended first. Eligibility (reproducible, safe, retestable) with its
 * reasons, the ranking (consequence, confidence, reach, effort, then number and id), the three groups,
 * the marked-intentional state, and what the Result screen's first card says on an example.com-shaped
 * page, a healthy site and a store site.
 */
import { describe, expect, it } from 'vitest';
import { FixSchema, type Check, type Fix, type FixtureDataset } from '@crawlmouse/types/v2';
import { findCheck, fixture, type FixtureName } from '../fixtures';
import { CHECKS } from '../recordings';
import {
  compareFixes,
  consequenceOf,
  effortMinutes,
  fixEligibility,
  NOTHING_MATERIAL,
  triageFixes,
} from './fix-triage';
import { resultView } from './result';

const NO_MAP = { nodes: [], positions: {} };
const CHECK_OF: Record<FixtureName, string> = {
  'bad-site': CHECKS.badFirstAudit,
  'clean-site': CHECKS.cleanFirstAudit,
  'challenged-site': CHECKS.challengedFirstAudit,
  'built-site': fixture('built-site').checks[0]!.id,
};

/** A fix from the bad site with a packet, used as the base every case edits. */
const PACKETED = fixture('bad-site').fixes.find((f) => f.packet !== null)!;

/** An eligible fix: detected, not gone, likely, with steps and a verify command, open. */
function fix(over: Partial<Fix> = {}): Fix {
  return {
    ...structuredClone(PACKETED),
    status: 'open',
    last_state: 'detected',
    gone: null,
    confidence: 'likely',
    recommendation_class: 'confirmed_defect',
    effort: { kind: 'minutes', minutes: 10 },
    affected_pages: 5,
    effect: {
      technical_seo: 1,
      technical_seo_pending_on: [],
      ai_readability: 0,
      ai_readability_pending_on: [],
      absorbed_by: null,
      estimate: true,
    },
    ...over,
  };
}

const withEffect = (seo: number, ai = 0): Fix['effect'] => ({
  technical_seo: seo,
  technical_seo_pending_on: [],
  ai_readability: ai,
  ai_readability_pending_on: [],
  absorbed_by: null,
  estimate: true,
});

describe('fixEligibility', () => {
  it('an eligible fix is reproducible, safe and retestable, with no reasons', () => {
    expect(fixEligibility(fix())).toEqual({
      reproducible: true,
      safe: true,
      retestable: true,
      eligible: true,
      reasons: [],
    });
  });

  it.each([
    ['not detected at the last check', { last_state: 'indeterminate' as const }, 'not_detected'],
    [
      'its page gone',
      { last_state: 'indeterminate' as const, gone: { status_code: 404 } },
      'page_gone',
    ],
    ['inconclusive', { confidence: 'inconclusive' as const }, 'inconclusive'],
  ])('is not reproducible when %s', (_, over, reason) => {
    const e = fixEligibility(fix(over));
    expect(e.reproducible).toBe(false);
    expect(e.eligible).toBe(false);
    expect(e.reasons).toContain(reason);
  });

  it('is not safe without steps: no packet, or a packet with no change line', () => {
    const none = fixEligibility(fix({ packet: null }));
    expect(none).toMatchObject({ safe: false, eligible: false });
    expect(none.reasons).toContain('no_steps');
    const empty = fixEligibility(fix({ packet: { ...PACKETED.packet!, change: [] } }));
    expect(empty).toMatchObject({ safe: false, retestable: true, eligible: false });
    expect(empty.reasons).toEqual(['no_steps']);
  });

  it('is not retestable without a verify command', () => {
    const e = fixEligibility(
      fix({
        packet: { ...PACKETED.packet!, verify: { ...PACKETED.packet!.verify, command: ' ' } },
      }),
    );
    expect(e).toMatchObject({ safe: true, retestable: false, eligible: false });
    expect(e.reasons).toEqual(['no_verify']);
  });

  it.each(['marked_done', 'unable_to_verify', 'verified_resolved'] as const)(
    'is not retestable in status %s',
    (status) => {
      const e = fixEligibility(fix({ status }));
      expect(e.retestable).toBe(false);
      expect(e.reasons).toContain('not_retestable');
    },
  );

  it('reopened is retestable', () => {
    expect(fixEligibility(fix({ status: 'reopened' })).eligible).toBe(true);
  });
});

describe('compareFixes', () => {
  const sorted = (fixes: Fix[]) => [...fixes].sort(compareFixes).map((f) => f.id);
  const id = (n: number) => `f0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

  it('orders by consequence first', () => {
    const a = fix({ id: id(1), number: 1, effect: withEffect(0.1) });
    const b = fix({ id: id(2), number: 2, effect: withEffect(0.23) });
    const c = fix({ id: id(3), number: 3, effect: withEffect(2, 3) });
    expect(sorted([a, b, c])).toEqual([id(3), id(2), id(1)]);
    expect(consequenceOf(c)).toBe(500);
  });

  it('then confidence, then reach, then effort', () => {
    const base = { effect: withEffect(1) };
    const likely = fix({ ...base, id: id(1), number: 1, confidence: 'likely' });
    const confirmed = fix({ ...base, id: id(2), number: 2, confidence: 'confirmed' });
    expect(sorted([likely, confirmed])).toEqual([id(2), id(1)]);

    const few = fix({ ...base, id: id(3), number: 3, affected_pages: 2 });
    const many = fix({ ...base, id: id(4), number: 4, affected_pages: 40 });
    expect(sorted([few, many])).toEqual([id(4), id(3)]);

    const slow = fix({
      ...base,
      id: id(5),
      number: 5,
      effort: { kind: 'templates', templates: 1, deploys: 1 },
    });
    const quick = fix({ ...base, id: id(6), number: 6, effort: { kind: 'minutes', minutes: 15 } });
    const unknown = fix({ ...base, id: id(7), number: 7, effort: null });
    expect(sorted([unknown, slow, quick])).toEqual([id(6), id(5), id(7)]);
    expect([effortMinutes(quick), effortMinutes(slow), effortMinutes(unknown)]).toEqual([
      15,
      60,
      Number.POSITIVE_INFINITY,
    ]);
  });

  it('breaks a full tie by number, then id, whatever the input order', () => {
    const a = fix({ id: id(9), number: 2 });
    const b = fix({ id: id(8), number: 1 });
    const c = fix({ id: id(7), number: 2 });
    const expected = [id(8), id(7), id(9)];
    for (const order of [
      [a, b, c],
      [c, b, a],
      [b, a, c],
      [c, a, b],
    ]) {
      expect(sorted(order)).toEqual(expected);
    }
  });

  it('does not let float noise order two equal consequences', () => {
    const a = fix({ id: id(1), number: 1, effect: withEffect(0.1, 0.2) });
    const b = fix({ id: id(2), number: 2, effect: withEffect(0.3) });
    expect(0.1 + 0.2).not.toBe(0.3);
    expect(sorted([b, a])).toEqual([id(1), id(2)]);
  });
});

describe('triageFixes', () => {
  const id = (n: number) => `f0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

  it('puts eligible defects in Fix now, eligible best practice in Opportunities, the rest in Needs review', () => {
    const t = triageFixes([
      fix({ id: id(1), number: 1, recommendation_class: 'documented_requirement' }),
      fix({ id: id(2), number: 2, recommendation_class: 'best_practice' }),
      fix({ id: id(3), number: 3, recommendation_class: 'experimental' }),
      fix({ id: id(4), number: 4, packet: null }),
    ]);
    expect(t.fixNow.map((x) => x.fix.id)).toEqual([id(1)]);
    expect(t.opportunities.map((x) => x.fix.id)).toEqual([id(2), id(3)]);
    expect(t.needsReview.map((x) => [x.fix.id, x.reasons])).toEqual([
      [id(4), ['no_steps', 'no_verify']],
    ]);
  });

  it('never puts a finding with no steps in Fix now, however large its effect', () => {
    for (const effect of [withEffect(0), withEffect(5, 20), withEffect(100)]) {
      const t = triageFixes([fix({ packet: null, effect })]);
      expect(t.fixNow).toEqual([]);
      expect(t.needsReview).toHaveLength(1);
    }
  });

  it('allows zero fixes', () => {
    expect(triageFixes([])).toEqual({ fixNow: [], needsReview: [], opportunities: [] });
  });

  it('marked intentional: out of Fix now, in Needs review, the fix object untouched', () => {
    const marked = fix({ id: id(1), number: 1, effect: withEffect(9) });
    const other = fix({ id: id(2), number: 2 });
    const before = structuredClone(marked);
    const t = triageFixes([marked, other], { intentional: new Set([id(1)]) });
    expect(t.fixNow.map((x) => x.fix.id)).toEqual([id(2)]);
    const held = t.needsReview.find((x) => x.fix.id === id(1))!;
    expect(held.reasons).toEqual(['marked_intentional']);
    expect(held.intentional).toBe(true);
    expect(held.eligibility.eligible).toBe(true);
    // the evidence is the fix itself, unchanged and the same object
    expect(held.fix).toBe(marked);
    expect(held.fix).toEqual(before);
  });
});

/** The Result view of a fixture's first audit after `edit`, with the options given. */
function view(
  name: FixtureName,
  edit: (c: Check, d: FixtureDataset) => void = () => {},
  intentional?: ReadonlySet<string>,
) {
  const d = structuredClone(fixture(name));
  edit(findCheck(d, CHECK_OF[name]), d);
  const v = resultView(d, CHECK_OF[name], {
    map: NO_MAP,
    asFirstSeen: name === 'bad-site',
    intentional,
  });
  return { v, d };
}

/**
 * The +0.23 homepage suggestion from the Pro review: a content fix on the homepage template, worth
 * +0.23, with no steps written.
 */
function homepageSuggestion(d: FixtureDataset, check: Check, n: number): Fix {
  const base = d.fixes.find((f) => f.site_id === check.site_id) ?? PACKETED;
  return FixSchema.parse({
    ...structuredClone(base),
    id: `f0000000-0000-4000-8000-${String(900 + n).padStart(12, '0')}`,
    site_id: check.site_id,
    fingerprint: `0f1e00000000${String(900 + n).padStart(4, '0')}`,
    number: 900 + n,
    type: 'missing_schema_description',
    section: 'content',
    title: 'Describe the homepage in its schema',
    detail: null,
    recommendation_class: 'documented_requirement',
    status: 'open',
    last_state: 'detected',
    last_measured_check_id: check.id,
    first_seen_check_id: check.id,
    confidence: 'inconclusive',
    affected_pages: 1,
    template_key: '/',
    crawler_uas: [],
    rank: 1,
    effect: withEffect(0, 0.23),
    effort: null,
    before_after: [],
    packet: null,
    gone: null,
  });
}

describe('the Result screen’s first card', () => {
  it('a healthy site: zero fixes, and it says plainly that nothing material is wrong', () => {
    const { v, d } = view('clean-site');
    expect(
      d.fixes.filter((f) => f.site_id === findCheck(d, CHECK_OF['clean-site']).site_id),
    ).toEqual([]);
    expect(v.fixes).toBeNull();
    expect(v.triage).toEqual({ fixNow: [], needsReview: [], opportunities: [] });
    if (v.first.kind !== 'all-clear') throw new Error(`got ${v.first.kind}`);
    expect(v.first.title).toBe(`${NOTHING_MATERIAL}.`);
  });

  it('the +0.23 homepage suggestion with no steps is in Needs review, never first', () => {
    const { v } = view('bad-site', (c, d) => {
      const top = homepageSuggestion(d, c, 1);
      // ranked first by the engine, ahead of every other fix
      for (const f of d.fixes) if (f.rank !== null) f.rank += 1;
      d.fixes.unshift(top);
    });
    const id = 'f0000000-0000-4000-8000-000000000901';
    expect(v.triage.fixNow).not.toContain(id);
    expect(v.triage.needsReview.find((r) => r.id === id)?.reasons).toEqual(
      expect.arrayContaining(['inconclusive', 'no_steps']),
    );
    expect(v.first.kind === 'fix' && v.first.title).not.toBe('Describe the homepage in its schema');
  });

  it('example.com-style: a one-page site whose only finding has no steps gets the Needs your review card, never "nothing material"', () => {
    const { v } = view('clean-site', (c, d) => {
      d.fixes.push(homepageSuggestion(d, c, 2));
    });
    expect(v.triage.fixNow).toEqual([]);
    expect(v.triage.needsReview).toHaveLength(1);
    if (v.first.kind !== 'review') throw new Error(`got ${v.first.kind}`);
    expect(v.first.label).toBe('Needs your review');
    expect(v.first.title).toBe('No confirmed fix to start with. One finding needs a look first.');
    expect(v.first.title).not.toContain(NOTHING_MATERIAL);
    expect(v.first.body).toBe(
      'One finding is held for review. Start with “Describe the homepage in its schema”. It is held because the evidence is inconclusive, no steps are written for it yet and there is no check to confirm it once changed.',
    );
    expect(v.first.action).toEqual({
      label: 'Review: Describe the homepage in its schema',
      href: '#',
    });
  });

  it('opportunities only: the Needs your review card names the top opportunity and links to it', () => {
    const OPP = 'f0000000-0000-4000-8000-000000000977';
    const { v } = view('clean-site', (c, d) => {
      d.fixes.push(
        FixSchema.parse({
          ...fix({ id: OPP, number: 77, recommendation_class: 'best_practice' }),
          site_id: c.site_id,
          last_measured_check_id: c.id,
          first_seen_check_id: c.id,
          title: 'Add question headings to guides',
        }),
      );
    });
    expect(v.triage.opportunities).toEqual([OPP]);
    if (v.first.kind !== 'review') throw new Error(`got ${v.first.kind}`);
    expect(v.first.label).toBe('Needs your review');
    expect(v.first.title).toBe('No confirmed fix to start with. One finding needs a look first.');
    expect(v.first.body).toContain('One is an opportunity, not a confirmed defect.');
    expect(v.first.body).toContain('Start with “Add question headings to guides”.');
    expect(v.first.action?.label).toBe('Review: Add question headings to guides');
  });

  it('the review card does not replace the unmeasured card when a part was not measured', () => {
    const { v } = view('clean-site', (c, d) => {
      d.fixes.push(homepageSuggestion(d, c, 3));
      c.without_js = null;
    });
    expect(v.triage.needsReview).toHaveLength(1);
    if (v.first.kind !== 'unmeasured') throw new Error(`got ${v.first.kind}`);
    expect(v.first.body).not.toContain('nothing to fix');
    // The table above the card counts the fix, so the card does not say none was found (#608 d).
    expect(v.fixes?.total).toBe(1);
    expect(v.first.label).toBe('Needs your review');
  });

  it('says "No fix found" only when the fixes table counts none (#608 d)', () => {
    for (const n of [0, 1, 2]) {
      const { v } = view('clean-site', (c, d) => {
        for (let i = 0; i < n; i++) d.fixes.push(homepageSuggestion(d, c, 3 + i));
        c.without_js = null;
      });
      if (v.first.kind !== 'unmeasured') throw new Error(`got ${v.first.kind}`);
      expect(v.fixes?.total ?? 0).toBe(n);
      expect(v.first.label === 'No fix found', `${n} fixes`).toBe(n === 0);
    }
  });

  it('a store site: the first card is the head of Fix now, and every Fix now fix is eligible', () => {
    const { v, d } = view('bad-site');
    const byId = new Map(d.fixes.map((f) => [f.id, f]));
    expect(v.triage.fixNow.length).toBeGreaterThan(0);
    for (const id of v.triage.fixNow) expect(fixEligibility(byId.get(id)!).eligible).toBe(true);
    if (v.first.kind !== 'fix') throw new Error(`got ${v.first.kind}`);
    expect(v.first.title).toBe(byId.get(v.triage.fixNow[0]!)!.title);
    const sorted = v.triage.fixNow.map((id) => byId.get(id)!);
    expect([...sorted].sort(compareFixes)).toEqual(sorted);
  });

  describe('the challenged site: AI readability withheld by the edge', () => {
    const EDGE = 'f0000000-0000-4000-8000-0000000000c9';
    const cases: [string, (c: Check, d: FixtureDataset) => void][] = [
      ['stored', () => {}],
      [
        'fresh open',
        (_c, d) => {
          const f = d.fixes.find((x) => x.id === EDGE)!;
          f.status = 'open';
        },
      ],
    ];
    for (const [name, edit] of cases) {
      it(`${name}: the edge fix is first, as Confirm and fix, and nothing says "nothing material"`, () => {
        const { v } = view('challenged-site', edit);
        expect(v.variant).toBe('withheld');
        expect(v.triage.fixNow[0]).toBe(EDGE);
        if (v.first.kind !== 'fix') throw new Error(`got ${v.first.kind}`);
        expect(v.first.confirm?.label).toBe('Start here');
        expect(v.first.confirm?.badge).toBe('Confirm and fix');
        expect(v.first.title).toBe(
          "Your firewall is challenging automated visitors, so we couldn't grade AI readability",
        );
        expect(v.first.body).toContain('likely challenged too');
        expect(v.first.body).toContain('not confirmed for the crawlers themselves');
        expect(v.first.body).toMatch(/OAI-SearchBot.*PerplexityBot.*Claude-SearchBot/);
        expect(v.first.body).toContain('Technical SEO is graded');
        expect(v.first.body).toContain('AI readability stays withheld');
        expect(v.first.steps).toContain('Cloudflare › Security › Settings');
        expect(v.first.steps).toContain(
          'Keep the challenge for unknown automation if you need it; only the crawlers you want need a way through.',
        );
        // the keep line is shown once, not repeated at the bottom of the steps
        expect(v.first.steps!.split('Keep the challenge for unknown automation').length - 1).toBe(
          1,
        );
        expect(v.first.confirm?.recheck.label).toBe("I've updated Cloudflare, re-check now");
        // the challenged site is kept: it re-runs from Sites, and there is no keep bar
        expect(v.keptUntil).toBeNull();
        expect(v.first.confirm?.recheck.href).toBe('/dashboard');
        expect(v.first.confirm?.keep).toBeNull();
        expect(JSON.stringify(v.first)).not.toContain(NOTHING_MATERIAL);
        expect(JSON.stringify(v.first)).not.toContain('Review the finding');
      });
    }

    it('unkept: the keep bar sits under the card, and the re-check is a new audit', () => {
      const { v } = view('challenged-site', (c, d) => {
        d.sites.find((s) => s.id === c.site_id)!.account_id = null;
      });
      if (v.first.kind !== 'fix') throw new Error(`got ${v.first.kind}`);
      expect(v.first.confirm?.recheck.href).toBe('/');
      expect(v.first.confirm?.keep).toEqual({
        body: "Keep this audit and we'll re-check after your change. Start 14 days of Pro: weekly checks and an alert if a crawler gets blocked again.",
        label: 'Keep this audit, start 14 days of Pro',
        href: '#keep',
      });
    });

    it('marked intentional still moves the edge fix out of Fix now', () => {
      const { v } = view('challenged-site', () => {}, new Set([EDGE]));
      expect(v.triage.fixNow).not.toContain(EDGE);
      expect(v.triage.needsReview.find((r) => r.id === EDGE)?.reasons).toContain(
        'marked_intentional',
      );
      expect(v.first.kind === 'fix' && v.first.confirm).toBeFalsy();
    });

    it('the edge fix is not promoted when AI readability is not withheld', () => {
      const edge = fixture('challenged-site').fixes.find((f) => f.id === EDGE)!;
      expect(triageFixes([edge]).fixNow).toEqual([]);
      expect(triageFixes([edge], { edgeWithheld: true }).fixNow.map((t) => t.confirm)).toEqual([
        true,
      ]);
      expect(triageFixes([{ ...edge, type: 'deep_pages' }], { edgeWithheld: true }).fixNow).toEqual(
        [],
      );
    });
  });

  it('marking the first fix intentional hides it from Fix now and keeps its evidence', () => {
    const before = view('bad-site').v;
    const top = before.triage.fixNow[0]!;
    const { v, d } = view('bad-site', () => {}, new Set([top]));
    expect(v.triage.fixNow).not.toContain(top);
    expect(v.triage.needsReview.find((r) => r.id === top)?.reasons).toContain('marked_intentional');
    expect(v.first.kind === 'fix' && v.first.title).not.toBe(
      d.fixes.find((f) => f.id === top)!.title,
    );
    // the evidence stays: the fix is still in the dataset, packet and all, and still in the table
    expect(d.fixes.find((f) => f.id === top)).toEqual(
      fixture('bad-site').fixes.find((f) => f.id === top),
    );
    expect(v.fixes!.rows.some((r) => r.key === top)).toBe(true);
  });
});
