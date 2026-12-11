/**
 * The Changes page as rendered, to d1/research/v2-changes.html (r5): the head band with the latest
 * check day's largest change and that day by site, then "All changes": the filters as links back to
 * the page, and the rows grouped by day, each with its pill, its sentence, one line of where, effect,
 * cause and time, and one link.
 */
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ChangesLogScreen } from '../../components/v2/screens/changes-log/ChangesLogScreen';
import {
  CHANGES_LOG_PATH,
  changesLogPreview,
} from '../../app/(v2-preview)/v2-preview/_preview/screens';

const render = (q = {}) => renderToStaticMarkup(<ChangesLogScreen data={changesLogPreview(q)} />);

describe('the Changes log, rendered', () => {
  const esc = (v: string) =>
    v.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;');

  it('heads the page with the band: the largest change, its fix, and the day by site', () => {
    const { band } = changesLogPreview();
    const html = render();
    expect(html).toMatch(new RegExp(`<h1[^>]*>${esc(band!.title).replace(/[.]/g, '\\.')}</h1>`));
    expect(html).toContain(esc(band!.eyebrow));
    expect(html).toContain(esc(band!.lead));
    expect(html).toContain(`>${band!.facts.title}</h2>`);
    for (const r of band!.facts.rows) {
      for (const v of [r.label, r.value, r.sub]) expect(html).toContain(esc(v));
    }
  });

  it('has one orange element, the band’s fix, and marks Changes in the rail', () => {
    const { band } = changesLogPreview();
    const html = render();
    const primary = [...html.matchAll(/<a [^>]*data-v2-primary[^>]*>/g)];
    expect(primary).toHaveLength(1);
    expect(primary[0]![0]).toContain(`href="${band!.action!.href}"`);
    expect(html).toMatch(/aria-current="page"[^>]*><span>Changes</);
  });

  it('lists the rows by day, each with its sentence, its line, its time and one link', () => {
    const data = changesLogPreview();
    const html = render();
    expect(html).toContain(`>${data.listTitle}</h2>`);
    const heads = [...html.matchAll(/data-v2-day="[^"]*"[^>]*>([^<]*)</g)].map((m) => m[1]);
    expect(heads).toEqual(data.days.map((d) => esc(d.label)));
    for (const r of data.rows) {
      for (const v of [r.summary, r.time, r.cause, r.link.label]) expect(html).toContain(esc(v));
      expect(html).toContain(`href="${r.link.href}"`);
      if (r.pages !== null) expect(html).toContain(esc(r.pages));
      if (r.effect !== 'none') expect(html).toContain(esc(r.effect));
    }
    expect([...html.matchAll(/data-v2-change-row=/g)]).toHaveLength(data.rows.length);
  });

  it('keeps a verdict on a crawler’s row', () => {
    const data = changesLogPreview();
    const html = render();
    const judged = data.rows.filter((r) => r.verdict !== null);
    expect(judged.length).toBeGreaterThan(0);
    for (const r of judged) expect(html).toContain(`data-v2-verdict="${r.verdict!.verdict}"`);
  });

  it('links each filter back to the page, the one in force marked, and the page posts nothing', () => {
    const html = render({ kind: 'opened' });
    const current = [...html.matchAll(/<a href="([^"]*)"[^>]*aria-current="true"[^>]*>([^<]*)</g)];
    expect(current.map(([, href, label]) => [label, href])).toEqual([
      ['All sites', `${CHANGES_LOG_PATH}?kind=opened`],
      ['New problem', `${CHANGES_LOG_PATH}?kind=opened`],
      ['Any time', `${CHANGES_LOG_PATH}?kind=opened`],
    ]);
    expect(html.slice(html.indexOf('<main'))).not.toMatch(/<form /);
    expect(html).toContain('2 of 14 entries match: new problem.');
  });

  it('says so in place of the list when nothing matches', () => {
    // drivepei.ca has one scheduled check that changed nothing (F-214) and no opened change.
    const html = render({ site: '50000000-0000-4000-8000-000000000004', kind: 'opened' });
    expect(html).toContain('No change matches these filters.');
    expect(html).not.toContain('data-v2-change-row');
  });

  it('says when a site filter names no site of this account, as a status', () => {
    const html = render({ site: 'e0000000-0000-4000-8000-000000000001' });
    expect(html).toContain('role="status"');
    expect(html).toContain('That site is not one you can see here');
    expect(html).not.toContain('e0000000-0000-4000-8000-000000000001');
    expect(render()).not.toContain('That site is not one you can see here');
  });
});
