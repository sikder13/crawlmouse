import { describe, expect, it } from 'vitest';
import type { FixEvent } from '@crawlmouse/types/v2';
import { recheckAfterMark } from './recheck-after-mark';

const FIX = 'f0000000-0000-4000-8000-000000000001';
const mark = (at: string): FixEvent => ({
  id: `b0000000-0000-4000-8000-${at.slice(11, 13)}0000000000`,
  fix_id: FIX,
  kind: 'marked_done',
  by_seat_id: null,
  at,
});
const row = (id: string, queued_at: string, trigger = 'fix_recheck', status = 'running') => ({
  id,
  queued_at,
  trigger,
  status,
});

describe('recheckAfterMark: the re-check the fix page speaks of (journey 6c)', () => {
  it('is the latest fix re-check queued at or after the last mark', () => {
    const rows = [
      row('a', '2026-12-02T03:00:00Z'),
      row('b', '2026-12-02T04:00:01Z'),
      row('c', '2026-12-02T04:10:00Z', 'scheduled'),
      row('d', '2026-12-02T03:59:59Z'),
    ];
    const events = [mark('2026-12-02T02:00:00Z'), mark('2026-12-02T04:00:00Z')];
    expect(recheckAfterMark(rows, events, FIX)).toEqual({
      id: 'b',
      status: 'running',
      queued_at: '2026-12-02T04:00:01Z',
    });
  });

  it('is null with no mark, or no fix re-check since it', () => {
    const rows = [row('a', '2026-12-02T03:00:00Z')];
    expect(recheckAfterMark(rows, [], FIX)).toBeNull();
    expect(recheckAfterMark(rows, [mark('2026-12-02T03:00:01Z')], FIX)).toBeNull();
    expect(
      recheckAfterMark(rows, [{ ...mark('2026-12-02T02:00:00Z'), fix_id: 'other' }], FIX),
    ).toBeNull();
  });
});
