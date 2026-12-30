/** Issue #657: how an event was seen, from its source or, without one, the kind of the look it names. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readEvents } from '../record/read-events';
import { recordEvent, type LookSource } from '../record/record-event';
import { eventHowSeen } from './event-how-seen';
import { howSeen } from './five-parts';
import { supabaseLookStore, type LookStore } from './look-store';
import { looksWorld, type LooksWorld } from './test-support/looks-world';

const NOW = '2026-12-29T12:00:00.000Z';

let w: LooksWorld;
let looks: LookStore;
beforeEach(async () => {
  w = await looksWorld();
  looks = supabaseLookStore(w.sb);
}, 120_000);
afterEach(async () => {
  await w?.db.close();
});

/** What is said of one event, written through the door and read back through it. */
async function said(lookId: string, source: LookSource | null): Promise<string | null> {
  await recordEvent(w.sb, {
    siteId: w.siteId,
    lookId,
    source,
    detectedAt: NOW,
    subject: 'crawler_access',
    summary: 'robots.txt rules for GPTBot changed: 1 rule added, 0 removed',
    where: 'robots.txt',
    pagesAffected: 0,
    ua: 'GPTBot',
    cause: null,
  });
  const [event] = await readEvents(w.sb, w.siteId, new Date(NOW));
  expect(event).toMatchObject({ source, look_id: lookId });
  return eventHowSeen(looks, event!);
}

describe('eventHowSeen', () => {
  it('says "You pressed Check now" of a manual look\'s event', async () => {
    expect(await said(await looks.openManual(w.siteId, NOW), null)).toBe('You pressed Check now');
  });

  it('says nothing of an unlabelled event whose look is of another kind', async () => {
    expect(await said(await looks.openDaily(w.siteId, '2026-12-29', NOW), null)).toBeNull();
  });

  it('says the source of an event that has one, also when its look is a manual one', async () => {
    const manual = await looks.openManual(w.siteId, NOW);
    expect(await said(manual, 'daily_look')).toBe('Daily watch');
    for (const [source, label] of [
      ['full_audit', 'Full audit'],
      ['daily_look', 'Daily watch'],
      ['hourly_robots_read', 'Hourly robots.txt read'],
      ['deploy_look', 'Deploy check'],
      ['rival_look', 'Competitor check'],
      ['fix_retest', 'Fix retest'],
    ] as const) {
      expect(await eventHowSeen(looks, { source, look_id: manual }), source).toBe(label);
      expect(howSeen({ source }), source).toBe(label);
    }
  });

  it('says nothing of a source with no label, also when its look is a manual one', async () => {
    const manual = await looks.openManual(w.siteId, NOW);
    for (const source of ['weekly_look', '']) {
      expect(await eventHowSeen(looks, { source, look_id: manual }), source).toBeNull();
    }
  });

  it('says nothing of an event that names no look, or one that is gone', async () => {
    expect(await eventHowSeen(looks, { source: null, look_id: null })).toBeNull();
    // Rows stored before S-631 have neither field.
    expect(await eventHowSeen(looks, {})).toBeNull();
    const gone = '00000000-0000-4000-8000-000000000657';
    expect(await eventHowSeen(looks, { source: null, look_id: gone })).toBeNull();
  });
});
