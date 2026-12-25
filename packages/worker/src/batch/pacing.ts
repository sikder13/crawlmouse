import type { SitePacing } from '@crawlmouse/types/v2';
import { bounded, CAPS } from '../rows/bounded.js';

/**
 * The pace each site was asked at during one batch, for the batch's `pacing` (E-3): the gap between
 * request starts in force at this batch's requests, and how many of its answers slowed the site. The
 * limiter is shared, so a gap another batch's answers widened shows here with no slowdown of our own.
 */
export class BatchPacing {
  private readonly sites = new Map<string, Omit<SitePacing, 'site'>>();

  /** A request to `site` starts, at `gapMs`. */
  started(site: string, gapMs: number): void {
    const gap = Math.round(gapMs);
    const s = this.sites.get(site);
    if (!s) {
      this.sites.set(site, {
        requests: 1,
        gap_ms_first: gap,
        gap_ms_min: gap,
        gap_ms_max: gap,
        gap_ms_last: gap,
        slowdowns: 0,
      });
      return;
    }
    s.requests++;
    this.saw(s, gap);
  }

  /** The request was answered and its pace recorded: the gap is now `gapMs`. */
  answered(site: string, gapMs: number, slowed: boolean): void {
    const s = this.sites.get(site);
    if (!s) return;
    if (slowed) s.slowdowns++;
    this.saw(s, Math.round(gapMs));
  }

  private saw(s: Omit<SitePacing, 'site'>, gap: number): void {
    s.gap_ms_min = Math.min(s.gap_ms_min, gap);
    s.gap_ms_max = Math.max(s.gap_ms_max, gap);
    s.gap_ms_last = gap;
  }

  list(): SitePacing[] {
    return [...this.sites].map(([site, s]) => ({ site: bounded(site, CAPS.site), ...s }));
  }
}
