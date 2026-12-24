import { describe, expect, it } from 'vitest';
import type { Site } from '@crawlmouse/types/v2';
import { fixture } from '../fixtures';
import type { AccountDataset } from './account';
import { competitorsView } from './competitors';

// bad-site's Pro trial account. Its first site names summitgear.co, compared at two of its checks.
const bad = fixture('bad-site');
const ACCOUNT = bad.accounts[0]!.id;
const OWNER = bad.seats[0]!;
const OUTFITTER = '50000000-0000-4000-8000-000000000001';
const viewer = { accountId: ACCOUNT, now: bad.as_of };
const view = (d: AccountDataset = bad, v: Parameters<typeof competitorsView>[1] = viewer) =>
  competitorsView(d, v);
const withSite = (patch: Partial<Site>): AccountDataset => ({
  ...bad,
  sites: bad.sites.map((s) => (s.id === OUTFITTER ? { ...s, ...patch } : s)),
});
const outfitter = (d?: AccountDataset, v?: Parameters<typeof competitorsView>[1]) =>
  view(d, v).sites.find((s) => s.key === OUTFITTER)!;

describe('competitorsView', () => {
  it('shows the site beside each named competitor, from the stored snapshot', () => {
    const [c, ...others] = outfitter().named;
    expect(others).toEqual([]);
    expect(c!.host).toBe('summitgear.co');
    // Read off the fixture's snapshot: 6 of 6 crawlers, 0.96 of the text, B- 72, A- 88, 4 signals.
    expect(c!.comparison!.rows.map((r) => r.theirs)).toEqual([
      '6 of 6',
      '96%',
      'B- · 72',
      'A- · 88',
      '4 of 7',
    ]);
  });

  it('reads the newest check that holds the comparison, not only the latest check', () => {
    const holding = bad.checks
      .filter((c) => c.site_id === OUTFITTER && c.competitors.length > 0)
      .sort((a, b) => Date.parse(a.finished_at!) - Date.parse(b.finished_at!));
    expect(holding.length).toBeGreaterThan(1);
    const newest = holding.at(-1)!;
    const score = (d: AccountDataset) => outfitter(d).named[0]!.comparison!.rows[2]!.theirs;
    const patched = (id: string, competitors: typeof newest.competitors) => ({
      ...bad,
      checks: bad.checks.map((c) => (c.id === id ? { ...c, competitors } : c)),
    });
    const changed = newest.competitors.map((c) => ({
      ...c,
      technical_seo: { score: 12, grade: 'F' as const },
    }));
    expect(score(patched(newest.id, changed))).toBe('F · 12');
    // With none on the newest, the earlier check's comparison is shown.
    expect(score(patched(newest.id, []))).toBe('B- · 72');
  });

  it('a snapshot of a competitor no longer named is not shown', () => {
    const s = outfitter(withSite({ competitor_hosts: [] }));
    expect(s.named).toEqual([]);
    expect(s.empty).toContain('No competitor named yet');
  });

  it('a named competitor with no stored comparison says it is not compared yet', () => {
    const [c] = outfitter(withSite({ competitor_hosts: ['rival.example'] })).named;
    expect(c).toMatchObject({ host: 'rival.example', comparison: null });
    expect(c!.note).toContain('Not compared yet');
  });

  it('a competitor past the plan’s number is named and not compared', () => {
    const limit = bad.accounts[0]!.limits.competitors_per_site;
    const first = Array.from({ length: limit }, (_, i) => `rival-${i}.example`);
    const { named } = outfitter(withSite({ competitor_hosts: [...first, 'summitgear.co'] }));
    expect(named.at(-1)).toMatchObject({
      host: 'summitgear.co',
      comparison: null,
      note: 'Not compared on your plan.',
    });
  });

  it('lists primary sites, the ones with a competitor first, with one primary action', () => {
    const { sites } = view(
      ((): AccountDataset => ({
        ...bad,
        sites: bad.sites.map((s) => ({
          ...s,
          competitor_hosts: s.host === 'drivepei.ca' ? ['rival.example'] : [],
        })),
      }))(),
    );
    expect(sites.map((s) => s.host)).toEqual([
      'drivepei.ca',
      'example-outfitter.com',
      'nahltech.com',
      'redbirdaviation.com',
    ]);
    expect(sites.filter((s) => s.action?.primary).map((s) => s.host)).toEqual([
      'example-outfitter.com',
    ]);
  });

  it('links an empty site to its settings, where a competitor is added', () => {
    const s = outfitter(withSite({ competitor_hosts: [] }));
    expect(s.action).toMatchObject({
      label: 'Add a competitor',
      href: `/sites/${OUTFITTER}#settings`,
      method: 'get',
    });
  });

  it('a developer is told who adds one, and is offered no control to add it', () => {
    const DEV = 'e0000000-0000-4000-8000-0000000000f2';
    const d = {
      ...withSite({ competitor_hosts: [] }),
      seats: [OWNER, { ...OWNER, id: DEV, role: 'developer' as const }],
    };
    const s = outfitter(d, { ...viewer, seatId: DEV });
    expect(s.empty).toContain('An owner or account manager adds one');
    expect(s.action!.label).toBe('Open the site page');
  });

  it('on Free, holds the Pro figures as Signals does, and links the plan', () => {
    const free: AccountDataset = {
      ...bad,
      accounts: bad.accounts.map((a) => ({
        ...a,
        state: 'free' as const,
        trial_ends_at: null,
        state_history: [{ state: 'free' as const, since: a.state_history[0]!.since }],
      })),
    };
    const s = outfitter(free);
    expect(s.named[0]!.comparison!.rows.map((r) => r.theirs).slice(-2)).toEqual([
      'with Pro',
      'with Pro',
    ]);
    expect(s.action!.href).toBe('/settings/plan');
  });
});
