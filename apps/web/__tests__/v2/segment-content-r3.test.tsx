import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { SEGMENT_PREVIEWS } from '../../app/(v2-preview)/v2-preview/_preview/segments';
import { ContentScreen } from '../../components/v2/screens/segment/ContentScreen';
import { SEGMENT_VARIANTS } from './_lib/screens';

/**
 * Content as the owner-approved file draws it (d2 research, v2-audit-sections.html,
 * `data-tab="content"`; CTO note 093): the checks by section in a framed table whose first column,
 * "What it looks for", carries each check's name and why it matters under it, and a card per check
 * on a phone.
 */
const text = (m: string) => m.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

describe.each(SEGMENT_VARIANTS)('Content body, %s', (variant) => {
  const data = SEGMENT_PREVIEWS.content(variant);
  const out = renderToStaticMarkup(<ContentScreen data={data} />);
  const t = text(out);

  it.runIf(data.grid !== null)(
    'heads the table "What it looks for", then one column per section',
    () => {
      const heads = [...out.matchAll(/<th scope="col" role="columnheader">([^<]*)<\/th>/g)].map(
        (m) => m[1],
      );
      expect(heads.slice(0, 1 + data.grid!.columns.length)).toEqual([
        'What it looks for',
        ...data.grid!.columns.map((c) => c.label),
      ]);
      expect(heads).not.toContain('Why it matters');
    },
  );

  it.runIf(data.grid !== null)('puts each check’s reason under its name, in its row header', () => {
    for (const r of data.grid!.rows) expect(t).toContain(`${r.label} ${r.why}`);
    expect(out.match(/role="rowheader"/g)?.length).toBeGreaterThanOrEqual(data.grid!.rows.length);
  });

  it.runIf(data.grid !== null)('keeps every result a button that opens its failing pages', () => {
    const cells = data.grid!.rows.flatMap((r) => r.cells.filter(Boolean));
    expect(out.match(/data-v2-cell="/g)?.length).toBe(cells.length);
  });
});

describe.each(SEGMENT_VARIANTS)('Content in the 092 pattern, %s', (variant) => {
  const data = SEGMENT_PREVIEWS.content(variant);
  const t = text(renderToStaticMarkup(<ContentScreen data={data} />));

  it.runIf(data.grid !== null)('puts "Fix these" before the checks table (CTO note 094)', () => {
    const fixes = t.indexOf('Fix these');
    expect(fixes).toBeGreaterThan(-1);
    expect(fixes).toBeLessThan(t.indexOf(data.grid!.title));
  });
});

// CTO note 095, item 9: each "See this fix with Pro" goes to the trial path the frame names — the
// keep bar on an unkept audit (keeping it starts the 14 days of Pro), the plan page on a kept audit
// read on Free — and a paid plan, which has the fixes, is offered none.
describe('Content: where "See this fix with Pro" goes', () => {
  const base = SEGMENT_PREVIEWS.content('bad-site');
  const buttons = (m: string) =>
    [...m.matchAll(/<a[^>]*href="([^"]*)"[^>]*>See this fix with Pro<\/a>/g)].map((x) => x[1]);
  const render = (frame: Partial<typeof base.frame>) =>
    renderToStaticMarkup(<ContentScreen data={{ ...base, frame: { ...base.frame, ...frame } }} />);

  it('has a Pro row to test against', () => {
    expect(base.fixes.pro.length).toBeGreaterThan(0);
  });

  it('on an unkept audit, goes to the keep bar, which is on the page', () => {
    const out = render({ keptUntil: 'Mon 26 Oct 2026, 02:34 UTC', offerHref: '#keep' });
    expect(buttons(out)).toEqual(base.fixes.pro.map(() => '#keep'));
    expect(out).toMatch(/id="keep"/);
  });

  it('on a kept audit read on Free, goes to the plan page', () => {
    const out = render({ keptUntil: null, offerHref: '/settings/plan' });
    expect(buttons(out)).toEqual(base.fixes.pro.map(() => '/settings/plan'));
  });

  it('on a paid plan, offers none', () => {
    expect(buttons(render({ keptUntil: null, offerHref: null }))).toEqual([]);
  });
});
