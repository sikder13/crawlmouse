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

  it.runIf(data.grid !== null)(
    'puts the section’s fixes before the checks table (CTO note 094)',
    () => {
      const fixes = t.indexOf('Fixes for quotable content');
      expect(fixes).toBeGreaterThan(-1);
      expect(fixes).toBeLessThan(t.indexOf(data.grid!.title));
    },
  );
});
