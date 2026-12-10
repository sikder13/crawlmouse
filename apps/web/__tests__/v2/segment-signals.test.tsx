import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { SEGMENT_PREVIEWS } from '../../app/(v2-preview)/v2-preview/_preview/segments';
import { RESULT_PREVIEWS } from '../../app/(v2-preview)/v2-preview/_preview/screens';
import type { ResultView } from '../../lib/v2/view/result';
import { fixture } from '../../lib/v2/fixtures';
import { signalsView } from '../../lib/v2/view/segment/signals';
import { SignalsScreen } from '../../components/v2/screens/segment/SignalsScreen';
import { applyChanges, COPY_CHANGES } from '../../lib/v2/copy-registry';
import { locked, lockedText, squash } from './_lib/lock';
import { SEGMENT_VARIANTS, segmentElement } from './_lib/screens';

const RESULT_OF = { 'bad-site': 'bad-site', clean: 'clean', challenged: 'challenged' } as const;
const door = (variant: (typeof SEGMENT_VARIANTS)[number]) =>
  (RESULT_PREVIEWS[RESULT_OF[variant]]() as ResultView).doors[5]!;

// The body lock against Final-Seg-Signals.dc.html is retired: CTO note 093 rebuilds this tab to the newer
// owner-approved file (d2 research, v2-audit-sections.html), and segment-signals-r3.test.tsx is its
// contract now (D1 question 007, notes/v2r/d1/questions/007-old-lock-for-r3-tabs.md).

describe.each(SEGMENT_VARIANTS)('Signals, %s', (variant) => {
  const html = renderToStaticMarkup(segmentElement('signals', variant));
  const data = SEGMENT_PREVIEWS.signals(variant);
  const d = door(variant);

  it('has one orange element: "Next: Changes" (FACTS orange convention: no free fix here)', () => {
    const primaries = html.match(/<[^>]*data-v2-primary=""[^>]*>[^<]*/g) ?? [];
    expect(primaries).toHaveLength(1);
    expect(primaries[0]).toMatch(/>Next: Changes$/);
  });

  it('counts what is present as the door does, and as the table rows show it', () => {
    const present = data.rows.filter((r) => r.status.label === 'present').length;
    // The headline counts only the signals that count (CTO note 095), and the overview's door says
    // the same sentence (d1/092; Q1 note 193 found the two disagreeing).
    const counting = data.rows.filter((r) => r.weight === 'Counts towards AI readability.');
    const countingPresent = counting.filter((r) => r.status.label === 'present').length;
    expect(data.headline.pill.label).toBe(
      counting.length ? `${countingPresent} of ${counting.length} that count` : 'none count yet',
    );
    expect(d.pill.label).toBe(data.headline.title.replace(/\.$/, ''));
    expect(data.tiles[0]!.value).toBe(String(present));
    expect(data.tiles[1]!.value).toBe(
      String(data.rows.filter((r) => r.status.label === 'absent').length),
    );
  });

  it('says what it read, in the door’s words', () => {
    expect('read' in d.coverage ? d.coverage.read : null).toBe(data.coverage.read);
  });

  it('names each signal that carries no weight under Watching, not in the table (CTO note 095)', () => {
    const none = data.rows.filter((r) => r.weight === 'Carries no weight in the grade.');
    const fold = /<details[^>]*data-v2-seen-no-effect=""[\s\S]*?<\/details>/.exec(html)?.[0] ?? '';
    for (const r of none) expect(fold).toContain(r.name);
    expect(html.split('Carries no weight in the grade.').length - 1).toBe(0);
  });
});

describe('a lock entry for a column the locked page hides on a phone', () => {
  it('is left out of the phone reading only, and still fails where it is not left out', () => {
    const hidden = COPY_CHANGES.filter((c) => c.screen === 'segment-signals' && c.hiddenOnPhone);
    expect(hidden.length).toBeGreaterThan(0);
    // The phone reading: the locked text without what the hidden column held.
    let phoneText = lockedText(locked('Final-Seg-Signals.dc.html'));
    for (const c of hidden) phoneText = phoneText.replace(squash(c.locked), '');
    expect(() => applyChanges(phoneText, 'segment-signals', squash, { phone: true })).not.toThrow();
    expect(() => applyChanges(phoneText, 'segment-signals', squash)).toThrow(/no longer matches/);
  });
});

describe('Signals for a plan that compares competitors (F-256)', () => {
  it('draws the compared competitor in full: no Pro ask, no audit-form wording, its own figures', () => {
    const d = fixture('bad-site');
    const check = d.checks.find((c) => c.competitors.length > 0)!;
    const data = signalsView(d, check.id, { competitors: 1 });
    const html = renderToStaticMarkup(<SignalsScreen data={data} />);
    expect(html).not.toContain('Compare with Pro');
    expect(html).not.toContain('named in the audit form');
    expect(html).not.toContain('with Pro');
    // summitgear.co's AI readability and its agent signals.
    expect(html).toContain('A- · 88');
    expect(html).toContain('4 of 7');
  });
});

// Note 168b's one-line Free note gave way to d1/094's 'Compare with a competitor' card (note 192:
// the approved design decides where D1's tabs and main meet); D1's Signals tests are its contract.
