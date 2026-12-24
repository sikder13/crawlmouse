import { describe, expect, it } from 'vitest';
import type { CheckFinished } from './check-events';
import {
  EXTERNAL_LINKS_STEP_S,
  EXTERNAL_LINKS_WALL_S,
  runExternalLinks,
  type ExternalLinkSteps,
} from './external-links';

const CHECK: CheckFinished = {
  checkId: '11111111-1111-4111-8111-111111111111',
  siteId: '22222222-2222-4222-8222-222222222222',
  accountId: '33333333-3333-4333-8333-333333333333',
  status: 'finished',
};

/** Fake steps: `links` to ask, `perStep` of them asked in each step of `secondsPerStep`. */
function drive(links: number, perStep: number, secondsPerStep = 60) {
  const ids: string[] = [];
  const given: number[] = [];
  let now = 1_000;
  let left = links;
  const steps: ExternalLinkSteps = {
    plan: async () => ({ links, at: now }),
    probe: async (_c, stepMs) => {
      given.push(stepMs);
      left = Math.max(0, left - perStep);
      now += secondsPerStep * 1000;
      return { left, at: now };
    },
    finish: async () => ({ not_reached: left }),
  };
  const step = {
    run: async <T>(id: string, fn: () => Promise<T>) => {
      ids.push(id);
      return fn();
    },
  };
  return { ids, given, run: runExternalLinks({ check: CHECK, step }, steps) };
}

describe('the external links run', () => {
  it('asks nothing when the plan holds no link: a Free account, or a site with none', async () => {
    const d = drive(0, 100);
    expect(await d.run).toEqual({ links: 0, probes: 0, not_reached: 0 });
    expect(d.ids).toEqual(['plan']);
  });

  it('probes until no link is left, and needs no finish', async () => {
    const d = drive(500, 200);
    expect(await d.run).toEqual({ links: 500, probes: 3, not_reached: 0 });
    expect(d.ids).toEqual(['plan', 'probe-0', 'probe-1', 'probe-2']);
    expect(d.given[0]).toBe(EXTERNAL_LINKS_STEP_S * 1000);
  });

  it('starts no probe past the wall, gives the last what is left of it, and records the rest', async () => {
    const d = drive(500, 1, 400);
    // Steps start at 0, 400 and 800 s of 900; at 1,200 none can.
    expect(await d.run).toEqual({ links: 500, probes: 3, not_reached: 497 });
    expect(d.ids).toEqual(['plan', 'probe-0', 'probe-1', 'probe-2', 'finish']);
    expect(d.given[2]).toBe((EXTERNAL_LINKS_WALL_S - 800) * 1000);
  });
});
