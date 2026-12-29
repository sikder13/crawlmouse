import { describe, expect, it } from 'vitest';
import {
  CONFIRM_READ_DELAY_MS,
  decideConfirm,
  recordSighting,
  type ConfirmRead,
} from './confirm-read';
import { accept, onConfirmed, onSighting, type Cause } from './incidents';

const ID = 'd0000000-0000-4000-8000-000000000001';
const SEEN = '2026-12-29T21:03:10.000Z';
const DUE = '2026-12-29T21:05:10.000Z';

const cause: Cause = {
  site_id: 'b0000000-0000-4000-8000-000000000001',
  cause_key: 'OAI-SearchBot:firewall',
  level: 'urgent',
};
const sighting = recordSighting(cause, '/products/a as OAI-SearchBot', SEEN);
const read = (o: Partial<ConfirmRead> = {}): ConfirmRead => ({
  at: DUE,
  timed_out: false,
  status: 403,
  sees_condition: true,
  ...o,
});

describe('the first sighting', () => {
  it('opens nothing, and has one read of the same thing due 2 minutes later', () => {
    expect(onSighting([], cause, SEEN, ID)).toEqual({ step: 'confirm' });
    expect(CONFIRM_READ_DELAY_MS).toBe(120_000);
    expect(sighting).toEqual({
      cause,
      target: '/products/a as OAI-SearchBot',
      seen_at: SEEN,
      confirm_at: DUE,
    });
  });

  it('is recorded for an urgent cause only', () => {
    expect(() => recordSighting({ ...cause, level: 'worth_knowing' }, 'x', SEEN)).toThrow(
      RangeError,
    );
  });
});

describe('the confirm read', () => {
  it('that agrees opens the incident as urgent, at the time of the read', () => {
    const at = '2026-12-29T21:05:12.000Z';
    expect(decideConfirm(sighting, read({ at }), [], ID)).toMatchObject({
      outcome: 'confirmed',
      answer: { step: 'open', incident: { id: ID, level: 'urgent', opened_at: at } },
    });
  });

  it('that disagrees opens nothing', () => {
    expect(decideConfirm(sighting, read({ status: 200, sees_condition: false }), [], ID)).toEqual({
      outcome: 'not_confirmed',
    });
  });

  it('taken before 2 minutes opens nothing, whatever it sees', () => {
    const early = read({ at: '2026-12-29T21:05:09.999Z' });
    expect(decideConfirm(sighting, early, [], ID)).toEqual({ outcome: 'too_early', sighting });
  });

  // Each is given as seeing the condition, and as not: neither confirms, clears or counts as a block.
  it.each([
    ['a timeout', { timed_out: true, status: null }, 'timeout'],
    ['a timeout after the status line', { timed_out: true, status: 403 }, 'timeout'],
    ['a 500', { status: 500 }, 'http_500'],
    ['a 503', { status: 503 }, 'http_503'],
    ['a 599', { status: 599 }, 'http_599'],
    ['no response', { status: null }, 'no_response'],
  ] as const)('that is %s is a failed look with its reason, and opens nothing', (_, o, reason) => {
    for (const sees_condition of [true, false]) {
      expect(decideConfirm(sighting, read({ ...o, sees_condition }), [], ID)).toEqual({
        outcome: 'failed_look',
        reason,
        sighting,
      });
    }
  });

  it.each([200, 403, 429, 499])('that answers %i is not a failed look', (status) => {
    expect(decideConfirm(sighting, read({ status }), [], ID).outcome).toBe('confirmed');
  });

  it('opens no second incident for one opened or accepted during the two minutes', () => {
    const first = onConfirmed([], cause, SEEN, ID);
    if (first.step !== 'open') throw new Error(first.step);
    expect(decideConfirm(sighting, read(), [first.incident], 'another-id')).toMatchObject({
      answer: { step: 'still_open', incident: { id: ID, last_seen_at: DUE } },
    });
    expect(decideConfirm(sighting, read(), [accept(first.incident, SEEN)], 'another-id')).toEqual({
      outcome: 'confirmed',
      answer: { step: 'accepted' },
    });
  });
});
