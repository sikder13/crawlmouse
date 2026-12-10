import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { SEGMENT_PREVIEWS } from '../../app/(v2-preview)/v2-preview/_preview/segments';
import { LinksScreen } from '../../components/v2/screens/segment/LinksScreen';
import type { LinksView } from '../../lib/v2/view/segment/links';
import { SEGMENT_VARIANTS } from './_lib/screens';

/**
 * Links and pages as the owner-approved file draws it (d2 research, v2-audit-sections.html,
 * `data-tab="links"`; CTO note 093): one panel, "What we checked on each page", with what was
 * checked beside it and a card per check inside it.
 */
const html = (data: LinksView) => renderToStaticMarkup(<LinksScreen data={data} />);
const text = (m: string) => m.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

describe.each(SEGMENT_VARIANTS)('Links body, %s', (variant) => {
  const data = SEGMENT_PREVIEWS.links(variant);
  const t = text(html(data));

  it('heads one panel with what was checked, the coverage beside it', () => {
    expect(t).toContain(`What we checked on each page ${data.coverage.read}`);
  });

  it('gives each check its card, in the file’s order, each with its own reading', () => {
    const order = [
      data.errors.heading,
      'Redirects',
      data.titles.heading,
      data.descriptions.heading,
      'Headings',
    ];
    const at = order.map((h) => t.indexOf(`${h} `, t.indexOf('What we checked on each page')));
    expect(at.every((i) => i > 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(t).toContain(`${data.titles.missingLine}`);
    expect(t).toContain(`${data.descriptions.sharedLine}`);
    expect(t).toContain(`Headings ${data.headings}`);
    if (data.redirects.empty) expect(t).toContain(`Redirects ${data.redirects.empty}`);
    if (!data.broken.rows.length && !data.errors.rows.length && data.broken.empty)
      expect(t).toContain(`${data.errors.heading} ${data.broken.empty}`);
  });

  it('lists every missing description it was given', () => {
    for (const p of data.descriptions.missing.shown) expect(t).toContain(p.path);
  });
});

describe('a check that found pages', () => {
  const base = SEGMENT_PREVIEWS.links('bad-site');
  const row = {
    url: 'https://x.test/gone',
    path: '/gone',
    status: 404,
    via: [],
    linkedSummary: '/a',
    linkedFrom: [],
  } as unknown as LinksView['broken']['rows'][number];

  it('draws broken links as a table of their own, with the missing page and its status', () => {
    const t = text(html({ ...base, broken: { rows: [row], empty: null } }));
    expect(t).toContain('Broken links Missing page Status Linked from /gone');
    expect(t).toContain('404');
  });
});
