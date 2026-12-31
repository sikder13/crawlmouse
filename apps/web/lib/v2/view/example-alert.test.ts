/** When the example alert is sent, and that the minute it is worked out from is the job's own. */
import { describe, expect, it } from 'vitest';
import { createRobotsTickFn } from '../../../../../inngest/looks';
import { CONFIRM_READ_DELAY_MS } from '../monitor/confirm-read';
import { ROBOTS_READ_MINUTE } from '../watch-limits';
import { robotsAlertAt } from './example-alert';

describe('robotsAlertAt', () => {
  it('reads robots.txt at the minute the job does', () => {
    const fn = createRobotsTickFn({
      robotsDue: async () => ({ sent: 0 }),
      robotsRead: async () => ({ skip: '' }),
    } as Parameters<typeof createRobotsTickFn>[0]);
    const { triggers } = (fn as unknown as { opts: { triggers: unknown } }).opts;
    expect(triggers).toEqual([{ cron: `${ROBOTS_READ_MINUTE} * * * *` }]);
  });

  it.each([
    ['later in the same hour', '2026-10-29T23:10:00Z', '2026-10-29T23:37:00Z'],
    ['in the next hour', '2026-10-29T23:40:00Z', '2026-10-30T00:37:00Z'],
    ['an hour on, for a change at the read itself', '2026-10-29T23:37:00Z', '2026-10-30T00:37:00Z'],
  ])('is the first read after the change, %s, and the confirming read', (_when, changed, read) => {
    expect(Date.parse(robotsAlertAt(changed)) - Date.parse(read)).toBe(CONFIRM_READ_DELAY_MS);
  });
});
