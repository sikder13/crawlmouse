import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { SEGMENT_PREVIEWS } from '../../app/(v2-preview)/v2-preview/_preview/segments';
import { fixture } from '../../lib/v2/fixtures';
import { signalsView, type SignalsView } from '../../lib/v2/view/segment/signals';
import { SignalsScreen } from '../../components/v2/screens/segment/SignalsScreen';
import { numberWord } from '../../lib/v2/words';
import { SEGMENT_VARIANTS } from './_lib/screens';

/**
 * Signals as the owner-approved file draws it (d2 research, v2-audit-sections.html, the
 * `data-tab="signals"` screens; CTO note 093): one framed table of the signals with six columns,
 * a phone card per signal, the competitor against this site, and the ask when none is compared.
 */
const html = (data: SignalsView) => renderToStaticMarkup(<SignalsScreen data={data} />);
const text = (markup: string) => markup.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

describe.each(SEGMENT_VARIANTS)('Signals body, %s', (variant) => {
  const data = SEGMENT_PREVIEWS.signals(variant);
  const out = html(data);

  it('has the file’s six columns, in its order', () => {
    const heads = [...out.matchAll(/<th scope="col" role="columnheader">([^<]*)<\/th>/g)].map(
      (m) => m[1],
    );
    expect(heads.slice(0, 6)).toEqual([
      'Signal',
      'Status',
      'What to do',
      'Measured effect',
      'Who reads it',
      'Grade',
    ]);
  });

  it('heads the table with the count of signals, and beside it what was tested', () => {
    const word = numberWord(data.rows.length);
    expect(text(out)).toContain(`The ${word} signals ${data.coverage.read}`);
  });

  it('gives each signal one row: its name, where it was looked for, and what it is worth', () => {
    expect(out.match(/role="rowheader"/g)?.length).toBeGreaterThanOrEqual(data.rows.length);
    for (const r of data.rows) {
      expect(text(out)).toContain(`${r.name} ${r.where}`);
      expect(text(out)).toContain(`Grade ${r.weight ?? 'Not checked in this audit.'}`);
    }
  });

  it('no longer shows the recommendation class, which the file drops', () => {
    expect(out).not.toContain('data-v2-recommendation=');
    expect(out).not.toMatch(/experimental hypothesis|supported best practice/);
  });
});

describe('the competitor on Signals', () => {
  const d = fixture('bad-site');
  const check = d.checks.find((c) => c.competitors.length > 0)!;

  it('compared in full: "Against <host>", its verdict, You and the host as columns, and no ask', () => {
    const data = signalsView(d, check.id, { competitors: 1 });
    const c = data.compared[0]!;
    const t = text(html(data));
    expect(t).toContain(`Against ${c.host}`);
    if (c.verdict) expect(t).toContain(c.verdict);
    expect(t).toContain(`Measure You ${c.host}`);
    expect(t).not.toContain('Compare with a competitor, with Pro');
  });

  it('named but held for Pro: the same table with the held figures, and the ask under it', () => {
    const data = signalsView(d, check.id);
    expect(data.competitor).not.toBeNull();
    const t = text(html(data));
    expect(t).toContain(`Against ${data.competitor!.host}`);
    expect(t).toContain('with Pro');
    expect(t).toContain('Compare with a competitor, with Pro');
  });

  it('says nothing to a paid plan’s reader, who is offered nothing (offerHref null)', () => {
    const data = signalsView(d, check.id);
    const paid = html({ ...data, frame: { ...data.frame, keptUntil: null, offerHref: null } });
    expect(paid).not.toContain('Compare with a competitor, with Pro');
  });

  it('asks an unkept audit to keep it, and a kept Free audit to start Pro, each at its own href', () => {
    const data = signalsView(d, check.id);
    const anon = html({
      ...data,
      frame: { ...data.frame, keptUntil: 'Sun 25 Oct 2026, 02:33 UTC', offerHref: '#keep' },
    });
    expect(anon).toMatch(/<a[^>]*href="#keep"[^>]*>Keep this audit<\/a>/);
    const kept = html({
      ...data,
      frame: { ...data.frame, keptUntil: null, offerHref: '/settings/plan' },
    });
    expect(kept).toMatch(/<a[^>]*href="\/settings\/plan"[^>]*>Start 14 days of Pro<\/a>/);
  });
});
