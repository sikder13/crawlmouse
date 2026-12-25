/**
 * The line under a table's groups (S-518). The site settings table has one under each group but the
 * last. The crawler access matrix shares Table.module.css and also has a <tbody> a group, but its
 * approved screens have no such line: the rule's selector, read from the stylesheet, is run against
 * both rendered screens.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { JSDOM } from 'jsdom';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import { AccessScreen } from '../../components/v2/screens/segment/AccessScreen';
import { SiteScreen } from '../../components/v2/screens/site/SiteScreen';
import { SEGMENT_PREVIEWS } from '../../app/(v2-preview)/v2-preview/_preview/segments';
import { shellPreview, sitePreview } from '../../app/(v2-preview)/v2-preview/_preview/accounts';

const css = readFileSync(
  join(__dirname, '..', '..', 'components', 'v2', 'Table.module.css'),
  'utf8',
);
const selector = css.match(
  /\n\.table (tbody:not\(:last-child\)[^{]*) \{\s*border-bottom: 1px solid var\(--v2-line2\);\s*\}/,
)![1]!;

const table = (el: ReactElement, label: string) =>
  new JSDOM(renderToStaticMarkup(el)).window.document.querySelector(
    `table[aria-label="${label}"]`,
  )!;

/** For each <tbody>, whether the rule draws a line under it. */
const lines = (t: Element) => {
  const matched = [...t.querySelectorAll(selector)];
  return [...t.querySelectorAll('tbody')].map((b) => matched.some((td) => b.contains(td)));
};

describe('the line between a table’s groups', () => {
  it('is under every group of the site settings but the last', () => {
    const drawn = lines(
      table(
        <SiteScreen data={sitePreview('home')} shell={shellPreview('home')} />,
        'Site settings',
      ),
    );
    expect(drawn).toEqual([true, true, true, false]);
  });

  it('is under no crawler group of the access matrix', () => {
    const drawn = lines(
      table(<AccessScreen data={SEGMENT_PREVIEWS.access('bad-site')} />, 'Crawler access matrix'),
    );
    expect(drawn.length).toBeGreaterThan(1);
    expect(drawn).not.toContain(true);
  });
});
