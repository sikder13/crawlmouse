import type { ExternalLinks } from '@crawlmouse/types/v2';
import { bounded, CAPS } from '../rows/bounded.js';
import { jsonBytes } from './json-bytes.js';

/**
 * What one batch keeps of its pages' external links, in the bytes their JSON takes. Separate from the
 * room for page text and edges (crawl.ts MAX_RESULT_TEXT_BYTES), so recording them never leaves a
 * page's text or links out. MAX_RESULT_BYTES (store.ts) still holds twice MAX_BATCH_CONCURRENCY of the
 * largest result measured with this added to each: external-links.test.ts holds the sum.
 */
export const MAX_EXTERNAL_BYTES = 128 * 1024;

/**
 * The keys, quotes and brackets of one entry's JSON; jsonBytes counts the URL between the quotes. Each
 * position is charged a comma, and the last one's, which JSON does not write, pays for the entry's.
 */
const ENTRY_OVERHEAD = '{"url":"","pages":[]}'.length;

/** A batch's external links, gathered page by page: one entry per URL, with the pages that carry it. */
export class ExternalLinkRoom {
  private readonly pages = new Map<string, number[]>();
  private left: number;
  private notKept = 0;

  constructor(bytes: number = MAX_EXTERNAL_BYTES) {
    this.left = bytes;
  }

  /** `urls` are the distinct external URLs of the batch's page at `page`. */
  add(page: number, urls: readonly string[]): void {
    // The position and its comma.
    const position = String(page).length + 1;
    for (const url of urls) {
      const held = this.pages.get(url);
      const cost = held ? position : jsonBytes(url) + ENTRY_OVERHEAD + position;
      const kept = cost <= this.left ? (held ? url : bounded(url, CAPS.url)) : null;
      if (kept === null) {
        this.notKept++;
        continue;
      }
      this.left -= cost;
      if (held) held.push(page);
      else this.pages.set(kept, [page]);
    }
  }

  result(): ExternalLinks {
    return {
      links: [...this.pages].map(([url, pages]) => ({ url, pages })),
      not_kept: this.notKept,
    };
  }
}
