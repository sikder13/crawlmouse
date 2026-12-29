/** Issue #657: how an event with no source was seen, read from the kind of the look it names. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { supabaseLookStore, type LookStore } from '../monitor/look-store';
import { looksWorld, type LooksWorld } from '../monitor/test-support/looks-world';
import { readEvents } from './read-events';
import { recordEvent, type LookSource } from './record-event';
import { unlabelledSourceWords } from './unlabelled-source';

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
  return unlabelledSourceWords(looks, event!);
}

describe('unlabelledSourceWords', () => {
  it('says "You pressed Check now" of a manual look\'s event', async () => {
    expect(await said(await looks.openManual(w.siteId, NOW), null)).toBe('You pressed Check now');
  });

  it('says nothing of an unlabelled event whose look is of another kind', async () => {
    expect(await said(await looks.openDaily(w.siteId, '2026-12-29', NOW), null)).toBeNull();
  });

  it('says nothing of an event that has a source, whatever its look', async () => {
    expect(await said(await looks.openManual(w.siteId, NOW), 'daily_look')).toBeNull();
  });

  it('says nothing of an event that names no look, or one that is gone', async () => {
    expect(await unlabelledSourceWords(looks, { source: null, look_id: null })).toBeNull();
    // Rows stored before S-631 have neither field.
    expect(await unlabelledSourceWords(looks, {})).toBeNull();
    const gone = '00000000-0000-4000-8000-000000000657';
    expect(await unlabelledSourceWords(looks, { source: null, look_id: gone })).toBeNull();
  });
});
