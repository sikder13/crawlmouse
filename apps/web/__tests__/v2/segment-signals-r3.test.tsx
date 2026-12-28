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

  // CTO note 095: the table holds only what is not in the Watching fold, so nothing is listed twice.
  // It is headed as the signals that count, so it holds those alone (#510).
  const tabled = data.rows.filter((r) => r.weight === 'Counts towards AI readability.');

  it('heads the table with the signals that count, and beside it what was tested', () => {
    const head =
      tabled.length === 1
        ? 'The signal that counts'
        : `The ${numberWord(tabled.length)} signals that count`;
    expect(text(out)).toContain(`${head} ${data.coverage.read}`);
  });

  it('gives each signal that counts one row: its name, where it was looked for, and its worth', () => {
    const table =
      /<table[^>]*aria-label="Agent-readiness signals"[\s\S]*?<\/table>/.exec(out)?.[0] ?? '';
    expect(table.match(/role="rowheader"/g)?.length ?? 0).toBe(tabled.length);
    for (const r of tabled) {
      expect(text(table)).toContain(`${r.name} ${r.where}`);
      expect(text(table)).toContain(`Grade ${r.weight}`);
    }
  });

  // The file drops the class; #510 labels the experimental signals, in the Watching fold only.
  it('shows no recommendation class but the experimental label, outside the table', () => {
    const table =
      /<table[^>]*aria-label="Agent-readiness signals"[\s\S]*?<\/table>/.exec(out)?.[0] ?? '';
    expect(table).not.toContain('data-v2-recommendation=');
    expect(out).not.toContain('supported best practice');
    expect(out.match(/data-v2-recommendation="experimental"/g)?.length ?? 0).toBe(
      data.rows.filter((r) => r.recommendation.cls === 'experimental').length,
    );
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

/**
 * The 092 tab pattern, owner-approved (CTO note 094): what to fix first, ranked; the signals that
 * change nothing yet folded away; then the full table.
 */
const SCORED = 'Counts towards AI readability.';

describe.each(SEGMENT_VARIANTS)('Signals in the 092 pattern, %s', (variant) => {
  const data = SEGMENT_PREVIEWS.signals(variant);
  const out = html(data);
  const t = text(out);
  const toFix = data.rows.filter((r) => r.weight === SCORED && r.status.state === 'bad');
  const watched = data.rows.filter((r) => r.weight !== SCORED);
  const untested = data.rows.filter((r) => r.weight === SCORED && r.status.label === 'not tested');

  it('opens with "Fix these", listing only the missing signals that count, numbered', () => {
    const at = t.indexOf('Fix these');
    expect(at).toBeGreaterThan(-1);
    // The table's head carries what was tested, and it is the last place on the page that says it.
    expect(at).toBeLessThan(t.lastIndexOf(data.coverage.read));
    const list = /data-v2-fix-these=""[\s\S]*?<\/section>/.exec(out)?.[0] ?? '';
    expect(list.match(/<li/g)?.length ?? 0).toBe(toFix.length);
    toFix.forEach((r, i) => expect(text(list)).toContain(`${i + 1} ${r.name}`));
    if (!toFix.length)
      expect(text(list)).toContain(
        untested.length
          ? 'Nothing to fix in what we could test.'
          : 'Every signal that counts towards the grade is present.',
      );
  });

  it('folds the signals that carry no weight, by name, closed', () => {
    const fold =
      /<details[^>]*data-v2-seen-no-effect=""[^>]*>[\s\S]*?<\/details>/.exec(out)?.[0] ?? '';
    expect(fold).not.toMatch(/<details[^>]*\sopen/);
    expect(text(fold)).toContain('Watching, no effect on your grade yet');
    for (const r of watched)
      expect(text(fold)).toContain(
        `${r.name} ${r.status.label[0]!.toUpperCase()}${r.status.label.slice(1)}: ${r.where}. ${r.advice}`,
      );
    for (const r of data.rows.filter((x) => x.weight === SCORED))
      expect(text(fold)).not.toContain(r.name);
  });
});
