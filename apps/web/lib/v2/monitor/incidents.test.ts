import { describe, expect, it } from 'vitest';
import {
  accept,
  acknowledge,
  LEVEL_LABELS,
  LEVELS,
  onConfirmed,
  onSighting,
  openIncident,
  recover,
  supersede,
  type Cause,
  type Incident,
} from './incidents';

const SITE = 'b0000000-0000-4000-8000-000000000001';
const OTHER_SITE = 'b0000000-0000-4000-8000-000000000002';
const ID = 'd0000000-0000-4000-8000-000000000001';
const T0 = '2026-12-29T21:00:00.000Z';
const T1 = '2026-12-29T22:00:00.000Z';
const T2 = '2026-12-29T23:00:00.000Z';

const urgent: Cause = {
  site_id: SITE,
  cause_key: 'OAI-SearchBot:firewall',
  level: 'urgent',
};
const worth: Cause = { ...urgent, cause_key: 'grade:technical_seo', level: 'worth_knowing' };

const opened = (cause: Cause = urgent, at = T0): Incident => {
  const a = onConfirmed([], cause, at, ID);
  if (a.step !== 'open') throw new Error(a.step);
  return a.incident;
};

describe('levels', () => {
  it('are the three approved values, each with its label', () => {
    expect([...LEVELS]).toEqual(['urgent', 'worth_knowing', 'for_the_record']);
    expect(LEVEL_LABELS).toEqual({
      urgent: 'Urgent',
      worth_knowing: 'Worth knowing',
      for_the_record: 'For the record',
    });
  });
});

describe('opening', () => {
  it('asks for the confirm read when an urgent cause is first seen, and opens nothing', () => {
    expect(onSighting([], urgent, T0, ID)).toEqual({ step: 'confirm' });
  });

  it('opens a cause of another level at once', () => {
    expect(onSighting([], worth, T0, ID)).toEqual({
      step: 'open',
      incident: {
        ...worth,
        id: ID,
        opened_at: T0,
        last_seen_at: T0,
        acknowledged_at: null,
        closed_at: null,
        close_reason: null,
      },
    });
  });
});

describe('one open incident per site and cause key', () => {
  it('moves the last-seen time of the open one, and opens no other', () => {
    const first = opened();
    const again = onSighting([first], urgent, T1, 'another-id');
    expect(again).toEqual({ step: 'still_open', incident: { ...first, last_seen_at: T1 } });
    expect(onConfirmed([first], urgent, T1, 'another-id')).toEqual(again);
  });

  it('keeps the later last-seen time when a look arrives out of order', () => {
    const seen = { ...opened(), last_seen_at: T2 };
    expect(onSighting([seen], urgent, T1, ID)).toEqual({ step: 'still_open', incident: seen });
  });

  it('is by both the site and the cause key', () => {
    const first = opened();
    expect(openIncident([first], urgent)).toBe(first);
    expect(openIncident([first], { ...urgent, site_id: OTHER_SITE })).toBeNull();
    expect(openIncident([first], { ...urgent, cause_key: 'GPTBot:firewall' })).toBeNull();
    expect(onSighting([first], { ...urgent, site_id: OTHER_SITE }, T1, ID).step).toBe('confirm');
  });

  it('opens again after a recovery', () => {
    const over = recover(opened(), T1);
    expect(onSighting([over], urgent, T2, ID).step).toBe('confirm');
    expect(onConfirmed([over], urgent, T2, ID).step).toBe('open');
  });
});

describe('“I’m on it”', () => {
  it('acknowledges an open incident once, and leaves it open', () => {
    const on = acknowledge(opened(), T1);
    expect(on).toMatchObject({ acknowledged_at: T1, closed_at: null, close_reason: null });
    expect(acknowledge(on, T2)).toBe(on);
    expect(onSighting([on], urgent, T2, ID)).toMatchObject({
      step: 'still_open',
      incident: { acknowledged_at: T1, last_seen_at: T2 },
    });
  });

  it('leaves a closed incident as it is', () => {
    const over = recover(opened(), T1);
    expect(acknowledge(over, T2)).toBe(over);
  });
});

describe('“This is intended”', () => {
  const accepted = accept(opened(), T1);

  it('closes the incident as accepted', () => {
    expect(accepted).toMatchObject({ closed_at: T1, close_reason: 'accepted' });
  });

  it('stops repeats for the same cause, at a sighting and at a confirm read', () => {
    expect(onSighting([accepted], urgent, T2, ID)).toEqual({ step: 'accepted' });
    expect(onConfirmed([accepted], urgent, T2, ID)).toEqual({ step: 'accepted' });
  });

  it('opens again when the cause changed, and on another site', () => {
    const changed = { ...urgent, cause_key: 'OAI-SearchBot:robots.txt' };
    expect(onSighting([accepted], changed, T2, ID).step).toBe('confirm');
    expect(onConfirmed([accepted], changed, T2, ID).step).toBe('open');
    expect(onConfirmed([accepted], { ...urgent, site_id: OTHER_SITE }, T2, ID).step).toBe('open');
  });

  it('holds past an earlier recovery of the same cause', () => {
    const over = recover(opened(), T0);
    expect(onSighting([over, accepted], urgent, T2, ID).step).toBe('accepted');
    expect(onSighting([accepted, over], urgent, T2, ID).step).toBe('accepted');
  });
});

describe('closing', () => {
  it('happens once: the first reason stands', () => {
    const over = recover(opened(), T1);
    expect(over).toMatchObject({ closed_at: T1, close_reason: 'recovered' });
    expect(accept(over, T2)).toBe(over);
    const intended = accept(opened(), T1);
    expect(recover(intended, T2)).toBe(intended);
    expect(supersede(intended, T2)).toBe(intended);
  });

  it('as superseded is not as accepted: the same cause can open again', () => {
    const replaced = supersede(opened(), T1);
    expect(replaced).toMatchObject({ closed_at: T1, close_reason: 'superseded' });
    expect(openIncident([replaced], urgent)).toBeNull();
    expect(onSighting([replaced], urgent, T2, ID).step).toBe('confirm');
    expect(onConfirmed([replaced], urgent, T2, ID).step).toBe('open');
  });
});
