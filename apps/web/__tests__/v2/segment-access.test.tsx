import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { SEGMENT_PREVIEWS } from '../../app/(v2-preview)/v2-preview/_preview/segments';
import { RESULT_PREVIEWS } from '../../app/(v2-preview)/v2-preview/_preview/screens';
import type { ResultView } from '../../lib/v2/view/result';
import { JSDOM } from 'jsdom';
import { VERDICTS } from '../../components/v2/verdicts';
import { SEGMENT_VARIANTS, segmentElement } from './_lib/screens';

const RESULT_OF = { 'bad-site': 'bad-site', clean: 'clean', challenged: 'challenged' } as const;
const door = (variant: (typeof SEGMENT_VARIANTS)[number]) =>
  (RESULT_PREVIEWS[RESULT_OF[variant]]() as ResultView).doors[0]!;

describe('Final-Segment (Crawler access), the bad site', () => {
  const html = renderToStaticMarkup(segmentElement('access', 'bad-site'));

  // The Final-Segment body lock is retired: Crawler access is rebuilt to the owner-approved d1/092
  // (notes 183, 185), whose order the old screen no longer describes. The contract is the r3 block
  // below, read from the view data (D1 note 187).

  it('has one orange element: the open fix’s "Copy as a prompt" (FACTS orange convention)', () => {
    const primaries = html.match(/<[^>]*data-v2-primary=""[^>]*>[^<]*/g) ?? [];
    expect(primaries).toHaveLength(1);
    expect(primaries[0]).toMatch(/>Copy as a prompt for your coding tool$/);
  });
});

describe.each(SEGMENT_VARIANTS)(
  'Crawler access, %s: it reconciles with the Result door',
  (variant) => {
    const data = SEGMENT_PREVIEWS.access(variant);
    const d = door(variant);

    it('shows the door’s pill as its headline pill', () => {
      expect(data.headline.pill).toEqual(d.pill);
    });

    it('counts the same AI crawlers in its tile, its matrix rows and the door', () => {
      const aiRows = data.groups.filter((g) => g.group !== 'search_engine').flatMap((g) => g.rows);
      const searchRows = data.groups.find((g) => g.group === 'search_engine')?.rows ?? [];
      expect(data.tiles[0]!.value).toBe(String(aiRows.length));
      const scored = data.groups.find((g) => g.group === 'ai_search')?.rows.length ?? 0;
      expect(data.tiles[0]!.note).toBe(`${scored} scored`);
      expect(d.footer).toContain(
        `${aiRows.length} AI crawlers (${scored} scored), ${searchRows.length} search engines by robots.txt`,
      );
    });

    it('counts its kept-out crawlers, by kind, as the matrix rows show them', () => {
      const rows = data.groups.filter((g) => g.group !== 'search_engine').flatMap((g) => g.rows);
      const label = data.headline.pill.label;
      const n = (re: RegExp) => Number(re.exec(label)?.[1] ?? 0);
      const count = (vs: string[]) => rows.filter((r) => vs.includes(r.verdict)).length;
      if (rows.some((r) => r.verdict === 'edge_blocks_automation')) {
        expect(label).toBe('blocks all automation');
      } else {
        expect(n(/(\d+) blocked/)).toBe(count(['disallowed_by_robots', 'blocked_by_ua_rule']));
        expect(n(/(\d+) challenged/)).toBe(count(['challenged_ua', 'refused_unverified']));
        expect(n(/(\d+) not measured/)).toBe(count(['not_measured']));
      }
    });

    it('agrees with the door on the section’s fixes', () => {
      const open = Number(/(\d+) fix(?:es)? open/.exec(d.footer)?.[1] ?? 0);
      const pro = Number(/(\d+) on Pro/.exec(d.footer)?.[1] ?? 0);
      expect(data.fixes.open.length).toBe(open);
      expect(data.fixes.proCount).toBe(pro);
    });

    it('draws the door’s coverage line', () => {
      expect('pages' in d.coverage ? d.coverage.pages : null).toEqual(data.coverage);
    });
  },
);

describe.each(SEGMENT_VARIANTS)('Crawler access to d1/092 (r3), %s', (variant) => {
  const data = SEGMENT_PREVIEWS.access(variant);
  const doc = new JSDOM(renderToStaticMarkup(segmentElement('access', variant))).window.document;
  const text = (e: Element | null | undefined) =>
    (e?.textContent ?? '').replace(/\s+/g, ' ').trim();

  it('heads the page with the view’s headline, then the fixes, the seen-no-effect fold, the table', () => {
    expect(text(doc.querySelector('main h1'))).toBe(data.headline.title);
    const order = ['[data-v2-open-fix], [data-v2-pro-fix]', '[data-v2-seen-no-effect]', '#evidence']
      .map((q) => doc.querySelector(q))
      .filter((e): e is Element => e !== null);
    for (let i = 1; i < order.length; i++) {
      expect(order[i - 1]!.compareDocumentPosition(order[i]!) & 4).toBe(4);
    }
  });

  it('lists each open fix, then each named Pro fix, in the view’s order', () => {
    const open = [...doc.querySelectorAll('[data-v2-open-fix]')];
    expect(open).toHaveLength(data.fixes.open.length);
    data.fixes.open.forEach((f, i) => expect(text(open[i])).toContain(f.title));
    const pro = [...doc.querySelectorAll('[data-v2-pro-fix]')];
    expect(pro).toHaveLength(data.fixes.pro.length);
    data.fixes.pro.forEach((f, i) => expect(text(pro[i])).toContain(f.title));
  });

  it('folds every unscored crawler the audit tested, with its verdict, and no scored one', () => {
    const fold = doc.querySelector('[data-v2-seen-no-effect]');
    const unscored = data.groups.filter((g) => g.group !== 'ai_search').flatMap((g) => g.rows);
    if (unscored.length === 0) {
      expect(fold).toBeNull();
      return;
    }
    for (const r of unscored) {
      expect(text(fold)).toContain(r.ua);
      expect(text(fold).toLowerCase()).toContain(VERDICTS[r.verdict].label.toLowerCase());
    }
    const scored = data.groups.filter((g) => g.group === 'ai_search').flatMap((g) => g.rows);
    for (const r of scored) {
      if (!unscored.some((u) => u.ua === r.ua)) expect(text(fold)).not.toContain(r.ua);
    }
  });

  it('draws the Pro line only where the frame has an offer', () => {
    expect(doc.querySelector('[data-v2-pro-line]') !== null).toBe(data.frame.offerHref !== null);
  });
});
