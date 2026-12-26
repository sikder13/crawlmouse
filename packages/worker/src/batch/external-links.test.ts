import { describe, expect, it } from 'vitest';
import { MAX_BATCH_CONCURRENCY } from '../config.js';
import CAPACITY from '../spec/capacity-measured.json' with { type: 'json' };
import { MAX_URLS_PER_BATCH } from './request.js';
import { ExternalLinkRoom, MAX_EXTERNAL_BYTES } from './external-links.js';
import { MAX_RESULT_BYTES } from './store.js';

describe('ExternalLinkRoom', () => {
  it('keeps one entry per URL, with every page that carries it', () => {
    const room = new ExternalLinkRoom();
    room.add(0, ['https://b.test/', 'https://c.test/']);
    room.add(3, ['https://b.test/']);
    expect(room.result()).toEqual({
      links: [
        { url: 'https://b.test/', pages: [0, 3] },
        { url: 'https://c.test/', pages: [0] },
      ],
      not_kept: 0,
    });
  });

  it('stays within its room in JSON bytes, and counts every link it leaves out', () => {
    const room = new ExternalLinkRoom();
    const perPage = 2000;
    for (let page = 0; page < MAX_URLS_PER_BATCH; page++) {
      // Half the links are on every page, half on this page alone.
      room.add(
        page,
        Array.from({ length: perPage }, (_, i) =>
          i % 2 ? `https://x.test/shared/"${i}` : `https://x.test/${page}/${i}`,
        ),
      );
    }
    const out = room.result();
    const bytes = Buffer.byteLength(JSON.stringify(out.links));
    expect(bytes).toBeLessThanOrEqual(MAX_EXTERNAL_BYTES + '[]'.length);
    // The room was used, not refused early.
    expect(bytes).toBeGreaterThan(MAX_EXTERNAL_BYTES - 200);
    const kept = out.links.reduce((n, l) => n + l.pages.length, 0);
    expect(kept + out.not_kept).toBe(perPage * MAX_URLS_PER_BATCH);
  });

  it('leaves the result store room for the largest results measured, each with its links full', () => {
    const largest = CAPACITY.worst_case.largest_result_bytes + MAX_EXTERNAL_BYTES;
    expect(MAX_BATCH_CONCURRENCY * largest * 2).toBeLessThanOrEqual(MAX_RESULT_BYTES);
  });
});
