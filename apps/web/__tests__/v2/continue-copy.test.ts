/**
 * What the Continue page says after a sign-in (lane e2, the design's co_trial, co_free and co_full).
 * Every number comes from the data or the plan table, so these pin the design's sentences at its own
 * example and then vary what the sentences are built from.
 */
import { describe, expect, it } from 'vitest';
import { landedCopy } from '../../components/v2/screens/continue/continue-copy';
import { LEDGER_KINDS } from '../../lib/auth/ledger';
import { GATES } from '../../lib/entitlement-v2';

const ENDS = '2026-11-08T02:41:00.000Z';
const IND = 'America/Indiana/Indianapolis';
const trial = { started: true as const, endsAt: ENDS, zone: 'America/New_York' };
const started = { host: 'example-outfitter.com', added: true as const, checkStarted: true };

describe('a started trial (co_trial)', () => {
  it('says the design’s sentences at its example', () => {
    expect(landedCopy({ trial, site: started })).toEqual({
      heading: 'Your account is ready, with 14 days of Pro.',
      pill: { state: 'ok', text: 'Pro until Sat 7 Nov 2026' },
      lines: [
        'Pro runs until Sat 7 Nov 2026, 21:41 EST, with no card; we email you three days before it ends.',
        'The first check of example-outfitter.com has started.',
      ],
    });
  });

  it('says the end in the account’s zone, not the browser’s', () => {
    const c = landedCopy({ trial: { ...trial, zone: 'UTC' } })!;
    expect(c.pill!.text).toBe('Pro until Sun 8 Nov 2026');
    expect(c.lines[0]).toContain('Sun 8 Nov 2026, 02:41 UTC,');
    expect(landedCopy({ trial: { ...trial, zone: IND } })!.lines[0]).toContain('21:41 EST');
  });
});

describe('a trial the ledger refused (co_free)', () => {
  it('says the design’s sentences, with Free’s limits from the plan table', () => {
    expect(landedCopy({ trial: { started: false }, site: started })).toEqual({
      heading: 'Your account is ready, on Free.',
      pill: { state: 'neutral', text: 'Free' },
      lines: [
        'This address, device or network has had a Pro trial before, so this account starts on Free: 1 site, monthly checks, 3 fixes per check.',
        'The first check of example-outfitter.com has started.',
      ],
    });
    // The design's numbers are the plan table's: the sentence is built from it.
    expect([GATES.free.maxSites, GATES.free.fixesVisible]).toEqual([1, 3]);
  });

  it('names every kind of value the ledger refuses on, and no other', () => {
    const line = landedCopy({ trial: { started: false } })!.lines[0]!;
    const NOUN = { email: 'address', device: 'device', ip24: 'network' } as const;
    for (const kind of LEDGER_KINDS) expect(line).toContain(NOUN[kind]);
    expect(Object.keys(NOUN).sort()).toEqual([...LEDGER_KINDS].sort());
  });
});

describe('a site the plan had no room for (co_full)', () => {
  it('Free: the design’s sentences, with Pro’s limit from the plan table', () => {
    expect(
      landedCopy({ site: { host: 'example-outfitter.com', added: false, limit: 1, tier: 'free' } }),
    ).toEqual({
      heading: 'You are signed in. The site was not added.',
      pill: { state: 'warn', text: 'site not added' },
      lines: [
        'Your plan’s one site is already in use, so example-outfitter.com was not added and nothing was checked.',
        `To check it, remove the other site from your dashboard, or move to Pro for up to ${GATES.pro.maxSites} sites.`,
      ],
    });
  });

  it('Pro: its own limit, and Agency’s as the move', () => {
    const c = landedCopy({ site: { host: 'b.example', added: false, limit: 5, tier: 'pro' } })!;
    expect(c.lines).toEqual([
      'Your plan’s five sites are already in use, so b.example was not added and nothing was checked.',
      `To check it, remove one of the other sites from your dashboard, or move to Agency for up to ${GATES.agency.maxSites} sites.`,
    ]);
  });

  it('Agency: no move is offered, since there is no larger plan', () => {
    const c = landedCopy({ site: { host: 'b.example', added: false, limit: 25, tier: 'agency' } })!;
    expect(c.lines[1]).toBe('To check it, remove one of the other sites from your dashboard.');
  });

  it('a started trial beside it does not hide that the site was not added', () => {
    const c = landedCopy({
      trial,
      site: { host: 'b.example', added: false, limit: 1, tier: 'free' },
    })!;
    expect(c.heading).toBe('You are signed in. The site was not added.');
  });
});

describe('the first check', () => {
  it('is said to have started only when it was requested', () => {
    const not = { ...started, checkStarted: false };
    expect(landedCopy({ trial, site: not })!.lines).toHaveLength(1);
    expect(landedCopy({ trial: { started: false }, site: not })!.lines).toHaveLength(1);
    expect(landedCopy({ trial })!.lines).toHaveLength(1);
  });

  it('a site added at a later sign-in: the plain heading, and the check line alone', () => {
    expect(landedCopy({ site: started })).toEqual({
      heading: null,
      pill: null,
      lines: ['The first check of example-outfitter.com has started.'],
    });
    expect(landedCopy({ site: { ...started, checkStarted: false } })).toBeNull();
  });
});

it('nothing decided: nothing to say', () => {
  expect(landedCopy(undefined)).toBeNull();
  expect(landedCopy({})).toBeNull();
});
