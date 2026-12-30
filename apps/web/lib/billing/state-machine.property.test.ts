import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { effectiveTier, GATES, type Extras, type Tier } from '../entitlement-v2';
import {
  FREE_START,
  legalityViolations,
  next,
  type EntitlementEvent,
  type EntitlementSnapshot,
  type SubscriptionStatus,
} from './state-machine';
import {
  planSites,
  planStagingSites,
  type PlannedSite,
  type PlannedStagingSite,
  type SiteChange,
  type StagingChange,
} from './state-machine-sites';

/**
 * Properties of the machine over generated event sequences (fast-check). Every sequence starts from
 * the state `handle_new_user` creates, so every snapshot visited is one the product can reach.
 */

const T0 = Date.parse('2026-11-01T00:00:00.000Z');
const DAY = 86_400_000;

const STATUSES: SubscriptionStatus[] = [
  'trialing',
  'active',
  'past_due',
  'canceled',
  'unpaid',
  'incomplete',
  'incomplete_expired',
  'paused',
];

const plan = fc.constantFrom('pro' as const, 'agency' as const);
const agencyExtras: fc.Arbitrary<Extras> = fc.record({
  seats: fc.integer({ min: 0, max: 20 }),
  sites: fc.integer({ min: 0, max: 25 }),
});
/** Three subscription ids, so events often name a subscription the account does not follow. */
const subscriptionId = fc.constantFrom('sub_A', 'sub_B', 'sub_C');

/** An event shape without its time; the sequence generator assigns the times. */
type Draft = (at: Date) => EntitlementEvent;

const subscriptionUpdated = fc
  .tuple(fc.constantFrom(...STATUSES), plan, fc.boolean(), agencyExtras, subscriptionId)
  .map(
    ([status, p, cancelAtPeriodEnd, extras, id]): Draft =>
      (at) => ({
        type: 'subscription_updated',
        at,
        subscriptionId: id,
        status,
        plan: p,
        cancelAtPeriodEnd,
        extras: p === 'agency' ? extras : { seats: 0, sites: 0 },
      }),
  );

/**
 * Every event except the three that can make a subscription the account's current one. Events that
 * name a subscription are here: on their own they can only follow a subscription already current.
 */
const noCardDrafts: fc.Arbitrary<Draft>[] = [
  fc.constant((at: Date) => ({ type: 'trial_started', at, variant: 'no_card' }) as const),
  fc.constant((at: Date) => ({ type: 'trial_reminder_due', at }) as const),
  subscriptionId.map(
    (id): Draft =>
      (at) => ({ type: 'trial_will_end', at, subscriptionId: id }),
  ),
  fc.constant((at: Date) => ({ type: 'trial_expired', at }) as const),
  subscriptionUpdated,
  subscriptionId.map(
    (id): Draft =>
      (at) => ({ type: 'subscription_deleted', at, subscriptionId: id }),
  ),
  subscriptionId.map(
    (id): Draft =>
      (at) => ({ type: 'invoice_payment_failed', at, subscriptionId: id }),
  ),
  fc.constant((at: Date) => ({ type: 'dispute_created', at }) as const),
  fc.constant((at: Date) => ({ type: 'past_due_lapsed', at }) as const),
  fc.constant((at: Date) => ({ type: 'recorded_only', at, stripeType: 'invoice.paid' }) as const),
];

/** The events that put a card behind an account: a paid checkout and the two card trials. */
/** Live statuses most of the time, so grants apply; ended ones often enough to exercise refusals. */
const liveOrEnded = fc.constantFrom<SubscriptionStatus>(
  'active',
  'trialing',
  'trialing',
  'canceled',
  'incomplete_expired',
);

const cardDrafts: fc.Arbitrary<Draft>[] = [
  fc.tuple(plan, subscriptionId, liveOrEnded, agencyExtras).map(
    ([p, id, status, extras]): Draft =>
      (at) => ({
        type: 'checkout_completed',
        at,
        plan: p,
        subscriptionId: id,
        subscriptionStatus: status,
        extras: p === 'agency' ? extras : { seats: 0, sites: 0 },
      }),
  ),
  fc.tuple(fc.integer({ min: 1, max: 30 * DAY }), subscriptionId, liveOrEnded).map(
    ([len, id, status]): Draft =>
      (at) => ({
        type: 'trial_started',
        at,
        variant: 'card_required',
        trialEnd: new Date(at.getTime() + len),
        subscriptionId: id,
        subscriptionStatus: status,
      }),
  ),
  fc.tuple(fc.integer({ min: 1, max: 30 * DAY }), subscriptionId, liveOrEnded).map(
    ([len, id, status]): Draft =>
      (at) => ({
        type: 'agency_trial_started',
        at,
        trialEnd: new Date(at.getTime() + len),
        subscriptionId: id,
        subscriptionStatus: status,
      }),
  ),
];

/**
 * A sequence of events, each between 2 days before and 20 days after the one before: Stripe does
 * not deliver in order, so later events may be stamped earlier.
 */
function sequence(drafts: fc.Arbitrary<Draft>[], maxLength = 40): fc.Arbitrary<EntitlementEvent[]> {
  return fc
    .array(fc.tuple(fc.oneof(...drafts), fc.integer({ min: -2 * DAY, max: 20 * DAY })), {
      maxLength,
    })
    .map((steps) => {
      let t = T0;
      return steps.map(([draft, gap]) => {
        t += gap;
        return draft(new Date(t));
      });
    });
}

const anySequence = sequence([...noCardDrafts, ...cardDrafts]);

const NAMES_A_SUBSCRIPTION = new Set([
  'trial_will_end',
  'subscription_updated',
  'subscription_deleted',
  'invoice_payment_failed',
]);
const GRANTS = new Set(['checkout_completed', 'trial_started', 'agency_trial_started']);

/** Every snapshot visited, paired with the event that led to it. */
function run(
  events: EntitlementEvent[],
): { before: EntitlementSnapshot; event: EntitlementEvent; after: EntitlementSnapshot }[] {
  const steps = [];
  let s: EntitlementSnapshot = FREE_START;
  for (const event of events) {
    const after = next(s, event).state;
    steps.push({ before: s, event, after });
    s = after;
  }
  return steps;
}

describe('entitlement state machine properties', () => {
  it('any sequence of events lands in a legal state at every step', () => {
    const reached = new Set<string>();
    const checkoutThenFailedPayment: EntitlementEvent[] = [
      {
        type: 'checkout_completed',
        at: new Date(T0),
        plan: 'pro',
        subscriptionId: 'sub_A',
        subscriptionStatus: 'active',
        extras: { seats: 0, sites: 0 },
      },
      { type: 'invoice_payment_failed', at: new Date(T0 + DAY), subscriptionId: 'sub_A' },
    ];
    const fixedSteps = run(checkoutThenFailedPayment);
    expect(fixedSteps.map(({ after }) => after.state)).toEqual(['pro', 'past_due']);
    fc.assert(
      fc.property(anySequence, (events) => {
        for (const { after } of run(events)) {
          expect(legalityViolations(after)).toEqual([]);
          reached.add(after.state);
        }
      }),
      // Always visit past_due, which 500 random sequences sometimes miss.
      { numRuns: 500, examples: [[checkoutThenFailedPayment]] },
    );
    expect([...reached].sort(), 'the generator did not visit every state').toEqual([
      'agency',
      'agency_trial',
      'free',
      'past_due',
      'pro',
      'pro_trial',
    ]);
  });

  it('without a card, an account never reaches a paid or past-due state', () => {
    let trials = 0;
    fc.assert(
      fc.property(sequence(noCardDrafts), (events) => {
        for (const { after } of run(events)) {
          expect(['free', 'pro_trial']).toContain(after.state);
          if (after.state === 'pro_trial') trials++;
        }
      }),
      { numRuns: 500 },
    );
    expect(trials, 'the generator never reached a trial').toBeGreaterThan(0);
  });

  it('a no-card trial reaches pro only through a paid checkout', () => {
    let leftTrial = 0;
    fc.assert(
      fc.property(anySequence, (events) => {
        for (const { before, event, after } of run(events)) {
          if (before.state !== 'pro_trial' || before.trialVariant !== 'no_card') continue;
          if (after.state !== 'pro_trial') leftTrial++;
          if (after.state === 'pro') expect(event.type).toBe('checkout_completed');
        }
      }),
      { numRuns: 500 },
    );
    expect(leftTrial, 'the generator never moved a no-card trial anywhere').toBeGreaterThan(0);
  });

  it('cancel-at-period-end changes nothing: same transition with the flag on or off, and never a pause', () => {
    let paid = 0;
    fc.assert(
      fc.property(anySequence, subscriptionUpdated, (events, draft) => {
        const steps = run(events);
        const s = steps.length > 0 ? steps[steps.length - 1]!.after : FREE_START;
        const e = draft(new Date(T0 + 400 * DAY));
        if (e.type !== 'subscription_updated') throw new Error('generator');
        const on = next(s, { ...e, cancelAtPeriodEnd: true });
        const off = next(s, { ...e, cancelAtPeriodEnd: false });
        expect(on).toEqual(off);
        // The pure cancellation: a paid account told only that it will cancel later.
        if (s.state === 'pro' || s.state === 'agency') {
          paid++;
          // On its own subscription, stamped after its last change, so neither rule ignores it.
          const cancelOnly = next(s, {
            ...e,
            subscriptionId: s.subscriptionId!,
            at: new Date((s.lastChangeAt?.getTime() ?? T0) + DAY),
            status: 'active',
            plan: s.tier as 'pro' | 'agency',
            extras: s.extras,
            cancelAtPeriodEnd: true,
          });
          expect(cancelOnly.outcome).toBe('ignored');
          expect(cancelOnly.effects.map((x) => x.kind)).not.toContain('pause_others');
        }
      }),
      { numRuns: 500 },
    );
    expect(paid, 'the generator never reached a paid account').toBeGreaterThan(0);
  });

  it('no event for a subscription the account does not follow changes it (disputes excepted)', () => {
    let tried = 0;
    fc.assert(
      fc.property(anySequence, (events) => {
        for (const { before, event, after } of run(events)) {
          if (!NAMES_A_SUBSCRIPTION.has(event.type)) continue;
          if ((event as { subscriptionId: string }).subscriptionId === before.subscriptionId)
            continue;
          tried++;
          expect(after).toBe(before);
        }
      }),
      { numRuns: 500 },
    );
    expect(tried, 'the generator never named another subscription').toBeGreaterThan(0);
  });

  it('a grant stamped a whole second or more before the last change changes nothing', () => {
    let tried = 0;
    fc.assert(
      fc.property(anySequence, (events) => {
        for (const { before, event, after } of run(events)) {
          const grant =
            GRANTS.has(event.type) ||
            (event.type === 'subscription_updated' && event.status === 'active');
          if (!grant || before.lastChangeAt === null) continue;
          if (event.at.getTime() > before.lastChangeAt.getTime() - 1000) continue;
          tried++;
          expect(after).toBe(before);
        }
      }),
      { numRuns: 500 },
    );
    expect(tried, 'the generator never produced a stale grant').toBeGreaterThan(0);
  });

  it('an event on our own clock never moves the last change', () => {
    const OURS = new Set(['trial_reminder_due', 'trial_expired', 'past_due_lapsed']);
    let tried = 0;
    fc.assert(
      fc.property(anySequence, (events) => {
        for (const { before, event, after } of run(events)) {
          const ours =
            OURS.has(event.type) || (event.type === 'trial_started' && event.variant === 'no_card');
          if (!ours || after === before) continue;
          tried++;
          expect(after.lastChangeAt).toEqual(before.lastChangeAt);
        }
      }),
      { numRuns: 500 },
    );
    expect(tried, 'no event on our clock ever changed an account').toBeGreaterThan(0);
  });

  it('a grant on a subscription that is no longer live changes nothing', () => {
    let tried = 0;
    fc.assert(
      fc.property(anySequence, (events) => {
        for (const { before, event, after } of run(events)) {
          if (!GRANTS.has(event.type) || !('subscriptionStatus' in event)) continue;
          // A checkout is live only on active; a trial start only on trialing.
          const live = event.type === 'checkout_completed' ? 'active' : 'trialing';
          if (event.subscriptionStatus === live) continue;
          tried++;
          expect(after).toBe(before);
        }
      }),
      { numRuns: 500 },
    );
    expect(tried, 'the generator never sent a grant on an ended subscription').toBeGreaterThan(0);
  });

  it('a revoke on the current subscription applies whatever its age', () => {
    let tried = 0;
    fc.assert(
      fc.property(
        anySequence,
        fc.integer({ min: -400 * DAY, max: 400 * DAY }),
        (events, offset) => {
          const steps = run(events);
          const s = steps.length > 0 ? steps[steps.length - 1]!.after : FREE_START;
          if (s.subscriptionId === null || s.state === 'free') return;
          tried++;
          const e: EntitlementEvent = {
            type: 'subscription_deleted',
            at: new Date(T0 + offset),
            subscriptionId: s.subscriptionId,
          };
          expect(next(s, e).state.state).toBe('free');
        },
      ),
      { numRuns: 500 },
    );
    expect(tried, 'the generator never reached a paid account').toBeGreaterThan(0);
  });

  it('past_due keeps its tier for 7 days from the first failure, then is Free', () => {
    let pastDue = 0;
    let stayed = 0;
    fc.assert(
      fc.property(anySequence, fc.integer({ min: 0, max: 30 * DAY }), (events, offset) => {
        for (const { before, after } of run(events)) {
          if (after.state !== 'past_due') continue;
          // Staying past due never moves the clock.
          pastDue++;
          if (before.state === 'past_due') {
            stayed++;
            expect(after.pastDueSince).toEqual(before.pastDueSince);
          }
          const since = after.pastDueSince!.getTime();
          const when = new Date(since + offset);
          expect(effectiveTier(after, when)).toBe(offset < 7 * DAY ? after.pastDueTier : 'free');
          const lapse = next(after, { type: 'past_due_lapsed', at: when });
          expect(lapse.state.state).toBe(offset < 7 * DAY ? 'past_due' : 'free');
        }
      }),
      // Reaching past_due and then receiving another event needs a card event, a failure on the
      // current subscription, then any event: rare enough that 300 runs sometimes found none.
      { numRuns: 2000 },
    );
    expect(pastDue, 'the generator never reached past_due').toBeGreaterThan(0);
    expect(stayed, 'no event ever arrived while already past due').toBeGreaterThan(0);
  });
});

// ─── Site effects ──────────────────────────────────────────────────────────────────────────────────

const site = (i: number, overrides: Partial<PlannedSite> = {}): PlannedSite => ({
  id: `site-${String(i).padStart(2, '0')}`,
  createdAt: new Date(T0 + i * DAY),
  schedule: 'weekly',
  pausedReason: null,
  ...overrides,
});

function applyChanges(sites: PlannedSite[], changes: SiteChange[]): PlannedSite[] {
  const byId = new Map(changes.map((c) => [c.id, c]));
  return sites.map((s) => {
    const c = byId.get(s.id);
    return c ? { ...s, schedule: c.schedule, pausedReason: c.pausedReason } : s;
  });
}

/** 1 to 30 running weekly sites, created on distinct days, in shuffled order. */
const runningSites = fc.integer({ min: 1, max: 30 }).chain((n) =>
  fc.shuffledSubarray(
    Array.from({ length: n }, (_, i) => site(i)),
    { minLength: n, maxLength: n },
  ),
);

describe('site effects of a transition', () => {
  it('pause_others: the first site keeps its monthly check and the others pause, for 1 to 30 sites', () => {
    fc.assert(
      fc.property(runningSites, (sites) => {
        const after = applyChanges(sites, planSites('pause_others', sites, 'free', 1));
        const oldest = [...after].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())[0]!;
        expect(oldest).toMatchObject({ schedule: 'monthly', pausedReason: null });
        for (const s of after.filter((x) => x.id !== oldest.id)) {
          expect(s).toMatchObject({ schedule: null, pausedReason: 'trial_ended' });
        }
      }),
    );
  });

  it('pause_others leaves a site the user paused alone, and still excepts only the oldest (ARCH-2 §3.2)', () => {
    const sites = [site(0, { schedule: null, pausedReason: 'user' }), site(1), site(2)];
    expect(planSites('pause_others', sites, 'free', 1)).toEqual([
      { id: 'site-01', schedule: null, pausedReason: 'trial_ended' },
      { id: 'site-02', schedule: null, pausedReason: 'trial_ended' },
    ]);
  });

  it('resume after pause_others runs the oldest sites up to the new limit', () => {
    fc.assert(
      fc.property(
        runningSites,
        fc.constantFrom(['pro', 5] as const, ['agency', 25] as const),
        (sites, [tier, limit]) => {
          const paused = applyChanges(sites, planSites('pause_others', sites, 'free', 1));
          const resumed = applyChanges(paused, planSites('resume', paused, tier, limit));
          const running = resumed.filter((s) => s.schedule !== null);
          expect(running).toHaveLength(Math.min(sites.length, limit));
          // Every running site is on the paid tier's weekly check, the first one included.
          expect(running.every((s) => s.schedule === 'weekly')).toBe(true);
        },
      ),
    );
  });

  it('resume moves a Free account’s one monthly site to weekly on an upgrade', () => {
    const sites = [site(0, { schedule: 'monthly' })];
    expect(planSites('resume', sites, 'pro', 5)).toEqual([
      { id: 'site-00', schedule: 'weekly', pausedReason: null },
    ]);
  });

  it('pause_over_limit pauses the newest running sites beyond the limit', () => {
    fc.assert(
      fc.property(runningSites, fc.integer({ min: 1, max: 30 }), (sites, limit) => {
        const after = applyChanges(sites, planSites('pause_over_limit', sites, 'pro', limit));
        const ordered = [...after].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
        ordered.forEach((s, i) => {
          if (i < limit) expect(s).toMatchObject({ schedule: 'weekly', pausedReason: null });
          else expect(s).toMatchObject({ schedule: null, pausedReason: 'over_limit' });
        });
      }),
    );
  });
});

// ─── Staging sites (owner ruling, 2026-11-02) ──────────────────────────────────────────────────────

const TIERS = Object.keys(GATES) as Tier[];

function applyStaging(sites: PlannedStagingSite[], changes: StagingChange[]): PlannedStagingSite[] {
  const byId = new Map(changes.map((c) => [c.id, c]));
  return sites.map((s) => {
    const c = byId.get(s.id);
    return c ? { ...s, pausedReason: c.pausedReason } : s;
  });
}

/** 0 to 12 staging sites, each running or paused for one of the reasons a site can carry. */
const stagingSites = fc
  .array(fc.constantFrom(null, 'user', 'staging_not_in_plan', 'trial_ended', 'over_limit'), {
    maxLength: 12,
  })
  .map((reasons): PlannedStagingSite[] =>
    reasons.map((pausedReason, i) => ({
      id: `staging-${String(i).padStart(2, '0')}`,
      pausedReason,
    })),
  );

describe('staging sites on a transition', () => {
  it('no staging site runs on Free: a running one pauses as staging_not_in_plan, another pause is kept', () => {
    fc.assert(
      fc.property(stagingSites, (sites) => {
        const after = applyStaging(sites, planStagingSites(sites, 'free'));
        expect(after.filter((s) => s.pausedReason === null)).toEqual([]);
        after.forEach((s, i) => {
          expect(s.pausedReason).toBe(sites[i]!.pausedReason ?? 'staging_not_in_plan');
        });
      }),
    );
  });

  it('the move back to a tier with staging runs again exactly the staging sites Free paused', () => {
    fc.assert(
      fc.property(stagingSites, fc.constantFrom<Tier>('pro', 'agency'), (sites, tier) => {
        // Free pauses the running ones and leaves every other pause as it was.
        const running = sites.map((s) => ({
          ...s,
          pausedReason: s.pausedReason === 'staging_not_in_plan' ? null : s.pausedReason,
        }));
        const onFree = applyStaging(running, planStagingSites(running, 'free'));
        const back = applyStaging(onFree, planStagingSites(onFree, tier));
        expect(back).toEqual(running);
      }),
    );
  });

  it('whether a tier pauses staging sites is its stagingAndDeployHooks gate, for every tier', () => {
    expect(TIERS.length).toBeGreaterThan(1);
    for (const tier of TIERS) {
      const sites: PlannedStagingSite[] = [
        { id: 'run', pausedReason: null },
        { id: 'gated', pausedReason: 'staging_not_in_plan' },
        { id: 'mine', pausedReason: 'user' },
      ];
      expect(planStagingSites(sites, tier), tier).toEqual(
        GATES[tier].stagingAndDeployHooks
          ? [{ id: 'gated', pausedReason: null }]
          : [{ id: 'run', pausedReason: 'staging_not_in_plan' }],
      );
    }
  });

  it('a tier keeps its staging sites as they are when they already fit it', () => {
    fc.assert(
      fc.property(stagingSites, fc.constantFrom(...TIERS), (sites, tier) => {
        const once = applyStaging(sites, planStagingSites(sites, tier));
        expect(planStagingSites(once, tier)).toEqual([]);
      }),
    );
  });

  it('hand-computed rows: Pro → Free → Pro', () => {
    const sites: PlannedStagingSite[] = [
      { id: 'a', pausedReason: null },
      { id: 'b', pausedReason: 'user' },
      { id: 'c', pausedReason: null },
    ];
    expect(planStagingSites(sites, 'pro')).toEqual([]);
    expect(planStagingSites(sites, 'free')).toEqual([
      { id: 'a', pausedReason: 'staging_not_in_plan' },
      { id: 'c', pausedReason: 'staging_not_in_plan' },
    ]);
    const onFree: PlannedStagingSite[] = [
      { id: 'a', pausedReason: 'staging_not_in_plan' },
      { id: 'b', pausedReason: 'user' },
      { id: 'c', pausedReason: 'staging_not_in_plan' },
    ];
    expect(planStagingSites(onFree, 'free')).toEqual([]);
    expect(planStagingSites(onFree, 'pro')).toEqual([
      { id: 'a', pausedReason: null },
      { id: 'c', pausedReason: null },
    ]);
  });

  it('planSites leaves staging alone: its primary-site effects never write staging_not_in_plan', () => {
    fc.assert(
      fc.property(
        runningSites,
        fc.constantFrom('pause_others', 'pause_over_limit', 'resume'),
        (sites, effect) => {
          const changes = planSites(effect, sites, effect === 'pause_others' ? 'free' : 'pro', 1);
          expect(changes.filter((c) => c.pausedReason === 'staging_not_in_plan')).toEqual([]);
        },
      ),
    );
  });
});
