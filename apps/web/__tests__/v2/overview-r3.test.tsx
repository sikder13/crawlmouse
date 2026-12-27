/**
 * The overview, rebuilt to the owner-approved d1/092 (notes 183, 185): the contract that replaces
 * the retired Final-Result body lock (screens.test.tsx). Each assertion reads what the page should
 * say from the view data the page is built from, so it holds for any fixture, not one example.
 */
import { describe, expect, it } from 'vitest';
import { JSDOM } from 'jsdom';
import { renderToStaticMarkup } from 'react-dom/server';
import { RESULT_PREVIEWS } from '../../app/(v2-preview)/v2-preview/_preview/screens';
import type { ResultView } from '../../lib/v2/view/result';
import { headline } from '../../components/v2/screens/result/ResultScreen';
import { resultElement } from './_lib/screens';

const VARIANTS = ['bad-site', 'clean', 'challenged'] as const;
const text = (e: Element | null | undefined) => (e?.textContent ?? '').replace(/\s+/g, ' ').trim();

describe.each(VARIANTS)('the overview to d1/092, %s', (name) => {
  const data = RESULT_PREVIEWS[name]() as ResultView;
  const doc = new JSDOM(renderToStaticMarkup(resultElement(name))).window.document;

  it('heads the page with one sentence built from the AI readability letter', () => {
    const h1 = doc.querySelectorAll('h1');
    expect(h1).toHaveLength(1);
    expect(text(h1[0])).toBe(headline(data));
  });

  it('draws AI readability first, then Technical SEO, each with its letter and score', () => {
    const cards = [...doc.querySelectorAll('[class*="_gap_"]')];
    expect(cards.map((c) => text(c.querySelector('[class*="_gapLabel_"]')) || null)).toEqual(
      [data.grades[1], data.grades[0]].map((g) => (g.withheld ? null : g.label)),
    );
    [data.grades[1], data.grades[0]].forEach((g, i) => {
      if (g.withheld) return;
      expect(text(cards[i]!.querySelector('[class*="_gapLetter_"]'))).toBe(g.letter);
      expect(text(cards[i]!.querySelector('[class*="_gapScore_"]'))).toBe(`${g.score} / 100`);
    });
  });

  it('lists every fix row of the view in order, with its rank, effect, effort and action', () => {
    const rows = [...doc.querySelectorAll('[class*="_fixes_"] tbody tr')];
    const want = data.fixes?.rows ?? [];
    expect(rows).toHaveLength(want.length);
    let rank = 1;
    want.forEach((f, i) => {
      const cells = rows[i]!.querySelectorAll('td');
      expect(text(cells[0])).toBe(f.count > 1 ? `${rank}–${rank + f.count - 1}` : `${rank}`);
      rank += f.count;
      expect(text(cells[1])).toContain(f.title);
      expect(text(cells[2])).toBe(f.points);
      expect(text(cells[3])).toBe(f.open ? (f.effort ?? '') : '');
      const a = cells[4]!.querySelector('a');
      expect(a?.getAttribute('href')).toBe(f.href);
      expect(text(a)).toBe(f.open ? 'Open' : 'See with Pro');
    });
  });

  it('offers Pro beside the fixes only on an audit nobody has kept', () => {
    expect(doc.querySelector('[id="pro"]') !== null).toBe(
      Boolean(data.fixes) && data.keptUntil !== null,
    );
  });

  it('lists every section of the view once, in order, with its pill, its fixes and its link', () => {
    const rows = [...doc.querySelectorAll('[class*="_check_"]')];
    expect(rows).toHaveLength(data.doors.length);
    data.doors.forEach((d, i) => {
      expect(text(rows[i]!.querySelector('[class*="_checkName_"]'))).toBe(d.title);
      const pill = rows[i]!.querySelector('[data-v2-pill]');
      expect(pill?.getAttribute('data-v2-pill')).toBe(d.pill.state);
      expect(text(pill)).toContain(d.pill.label);
      expect(text(rows[i]!.querySelector('[class*="_checkFix_"]'))).toBe(d.footer);
      if (!d.proofs?.length) {
        expect(rows[i]!.querySelector('[class*="_checkOpen_"]')?.getAttribute('href')).toBe(d.href);
      }
      expect(text(rows[i]!.querySelector('details p'))).toBe(d.body);
    });
  });
});

describe('the overview headline (§10: names only what the data holds)', () => {
  const base = RESULT_PREVIEWS['bad-site']() as ResultView;
  const ai = (
    letter: string | null,
    withheld = false,
    over: { estimated?: true } = {},
    emptyPage = false,
  ) =>
    headline({
      domain: 'a.com',
      grades: [base.grades[0], { ...base.grades[1], letter, withheld, ...over }],
      emptyPage,
    });

  it('uses "an" before a letter read with a vowel sound, "a" otherwise', () => {
    expect(ai('A')).toBe('AI search reads a.com as an A.');
    expect(ai('A−')).toBe('AI search reads a.com as an A−.');
    expect(ai('F')).toBe('AI search reads a.com as an F.');
    expect(ai('E')).toBe('AI search reads a.com as an E.');
    expect(ai('B+')).toBe('AI search reads a.com as a B+.');
    expect(ai('D')).toBe('AI search reads a.com as a D.');
    expect(ai('C')).toBe('AI search reads a.com as a C.');
  });

  it('says the audit finished when AI readability is withheld', () => {
    expect(ai(null, true)).toBe('The audit of a.com finished.');
  });

  it('says "about" before an estimated letter (issue #594, A1)', () => {
    expect(ai('B', false, { estimated: true })).toBe('AI search reads a.com as about a B.');
    expect(ai('A-', false, { estimated: true })).toBe('AI search reads a.com as about an A-.');
  });

  it('says what an empty page is, before any grade (issue #594, A7)', () => {
    expect(ai(null, true, {}, true)).toBe(
      'AI crawlers see an empty page on a.com. The content only appears after JavaScript runs.',
    );
  });
});

describe('fix 1 in full on the overview (d1/092)', () => {
  it.each(VARIANTS)(
    '%s: shows the packet’s steps and copies its prompt, as the view gives them',
    (name) => {
      const data = RESULT_PREVIEWS[name]() as ResultView;
      const doc = new JSDOM(renderToStaticMarkup(resultElement(name))).window.document;
      const card = doc.querySelector('#fix1');
      if (data.first.kind !== 'fix') {
        expect(card).toBeNull();
        return;
      }
      expect(card).not.toBeNull();
      expect(card!.querySelector('pre')?.textContent ?? null).toBe(data.first.steps);
      const copy = [...card!.querySelectorAll('button')].find((b) =>
        /Copy as a prompt/.test(b.textContent ?? ''),
      );
      expect(Boolean(copy)).toBe(data.first.prompt !== null);
      const open = [...card!.querySelectorAll('a')].find((a) => a.textContent === 'Open the fix');
      expect(open?.getAttribute('href')).toBe(data.first.href);
      // The edge fix to confirm leads with its re-check, wired to the re-run route.
      const recheck = [...card!.querySelectorAll('a')].find((a) =>
        /re-check now/.test(a.textContent ?? ''),
      );
      expect(recheck?.getAttribute('href') ?? null).toBe(data.first.confirm?.recheck.href ?? null);
    },
  );
});

describe('the Pro panel names no Agency plan (CTO 187)', () => {
  it.each(VARIANTS)('%s: no Agency price or feature on the overview', (name) => {
    const text = new JSDOM(renderToStaticMarkup(resultElement(name))).window.document.body
      .textContent;
    expect(text).not.toMatch(/Agenc(y|ies)/);
  });
});
