/**
 * The graded phase's picks on a check that re-checks a fix's original pages (issue #627). It takes the
 * picks sample.ts or group-sample.ts made and gives the originals their places, within the same
 * `maxRenders`:
 *
 *   1. A pick made for a template or a group (`open_fix`, `template`, `large_group`) stays that
 *      template's or group's, so what is covered does not change; where one of its originals is not
 *      picked yet, the original is rendered in the page's place.
 *   2. The originals left are rendered ahead of the picks made by rank alone (`pagerank`,
 *      `group_round`), which keep the places that remain.
 *
 * Originals go in the order given: those of fixes marked done first. An original with no place is not
 * rendered, and its re-check says so.
 */
import { renderable, type RenderCandidate } from './sample.js';
import type { GroupPickedFor } from './group-sample.js';

export interface OriginalSampledPage {
  url: string;
  template_key: string;
  /** `original` for a page picked because a fix was first found on it. */
  picked_for: GroupPickedFor | 'original';
}

/** The picks that stand for a template or a group rather than for the page's own rank. */
const COVERS: ReadonlySet<OriginalSampledPage['picked_for']> = new Set([
  'open_fix',
  'template',
  'large_group',
]);

export function preferOriginals(
  picks: readonly OriginalSampledPage[],
  originals: readonly RenderCandidate[],
  maxRenders: number,
  groups?: ReadonlyMap<string, string>,
): OriginalSampledPage[] {
  const picked = new Set(picks.map((p) => p.url));
  const waiting = new Map(
    originals.filter((p) => renderable(p) && !picked.has(p.url)).map((p) => [p.url, p]),
  );
  const wanted = new Set(originals.map((p) => p.url));
  const as = (p: RenderCandidate): OriginalSampledPage => ({
    url: p.url,
    template_key: p.template_key,
    picked_for: 'original',
  });
  const groupOf = (p: { url: string; template_key: string }) =>
    groups?.get(p.url) ?? p.template_key;

  const covering = picks
    .filter((p) => COVERS.has(p.picked_for))
    .map((p) => {
      if (wanted.has(p.url)) return p;
      const same = [...waiting.values()].find((o) =>
        p.picked_for === 'open_fix' ? o.template_key === p.template_key : groupOf(o) === groupOf(p),
      );
      if (same === undefined) return p;
      waiting.delete(same.url);
      return as(same);
    });
  const ranked = picks.filter((p) => !COVERS.has(p.picked_for));
  return [
    ...covering,
    ...ranked.filter((p) => wanted.has(p.url)),
    ...[...waiting.values()].map(as),
    ...ranked.filter((p) => !wanted.has(p.url)),
  ].filter((_, i) => i < maxRenders);
}
