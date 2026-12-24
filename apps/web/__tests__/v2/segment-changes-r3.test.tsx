import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  SEGMENT_PREVIEWS,
  changesHistoryPreview,
} from '../../app/(v2-preview)/v2-preview/_preview/segments';
import { ChangesScreen } from '../../components/v2/screens/segment/ChangesScreen';
import type { ChangesView } from '../../lib/v2/view/segment/changes';
import { SEGMENT_VARIANTS } from './_lib/screens';

/**
 * Changes as the owner-approved file draws it (d2 research, v2-audit-sections.html,
 * `data-tab="changes"`; CTO note 093): each change is a card, its time and pill on top, what
 * changed under them, then its facts as labelled lines, and the diff the check found.
 */
const html = (d: ChangesView) => renderToStaticMarkup(<ChangesScreen data={d} />);
const text = (m: string) =>
  m
    .replace(/<span[^>]*data-v2-sr-only=""[^>]*>[^<]*<\/span>/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/[●▲■○]/g, ' ')
    .replace(/\s+/g, ' ');

describe.each(SEGMENT_VARIANTS)('Changes body, %s: a first audit', (variant) => {
  const data = SEGMENT_PREVIEWS.changes(variant);
  const out = html(data);

  it('draws no change card, and says when changes appear', () => {
    expect(out).not.toContain('<article ');
    expect(text(out)).toContain('Changes appear here after the next check of this site.');
    expect(text(out)).not.toMatch(/another store|what a change looks like/i);
  });

  it('lists every audit of the site, its time beside it', () => {
    for (const h of data.history) expect(text(out)).toContain(`${h.when} ${h.label}`);
  });
});

describe.each(['history', 'challenged-history'] as const)('Changes body, %s', (name) => {
  const data = changesHistoryPreview(name);
  const out = html(data);
  const t = text(out);
  const { rows } = data;

  it('draws one card per change, as an article, with no change table', () => {
    expect(out.match(/<article /g)?.length ?? 0).toBe(rows.length);
    expect(out).not.toContain('role="columnheader"');
  });

  it('gives each card its time, pill, what changed and its labelled facts', () => {
    for (const r of rows) {
      expect(t).toContain(`${r.when} ${r.pill.label}`);
      expect(t).toContain(r.summary);
      expect(t).toContain(`Where ${r.where}`);
      expect(t).toContain(`Effect on grades ${r.effect}`);
      expect(t).toContain(`Cause ${r.cause}`);
      if (r.pages !== null) expect(t).toContain(`Pages ${r.pages}`);
      if (r.told !== null) expect(t).toContain(`Who was told ${r.told}`);
    }
  });

  it('lists every audit of the site, its time beside it', () => {
    for (const h of data.history) expect(t).toContain(`${h.when} ${h.label}`);
  });
});

describe('a change with a diff', () => {
  const data = changesHistoryPreview('history');
  const withDiff = { ...data.rows[0]!, diff: [{ sign: '+' as const, line: 'Disallow: /' }] };
  it('shows the diff under the card’s facts, as code', () => {
    const out = html({ ...data, rows: [withDiff] });
    expect(out).toMatch(/<pre[^>]*>\+ Disallow: \/<\/pre>/);
  });
});
