/**
 * The fix page's lede (note 157; Q2, production, fix pages at 390). The engine writes a packet's
 * context in markdown, with each page's address between backticks ("Failing pages: `https://…`").
 * The page shows those as code, not as literal backticks, and the line may break inside an address
 * (FixScreen.module.css `.lede`), so a long one cannot push the page wider than a phone.
 */
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { JSDOM } from 'jsdom';
import { FixScreen } from './FixScreen';
import { fixture } from '../../../../lib/v2/fixtures';
import { fixView } from '../../../../lib/v2/view/fix';
import { codeSpans } from './CodeSpans';
import { packetParagraph } from '../../../../lib/v2/view/segment/fixes';

const d = fixture('built-site');
const check = d.checks[0]!.id;
/** The built site's fixes whose lede lines (the packet's context) hold backticks. */
const backticked = d.fixes.filter(
  (f) => f.packet !== null && packetParagraph(f.packet).some((l) => l.includes('`')),
);
/** What each lede line holds between backticks, read with a pattern, not with `codeSpans`. */
const quoted = (lines: readonly string[]) =>
  lines.flatMap((l) => [...l.matchAll(/`([^`]*)`/g)].map((m) => m[1]));

function ledes(fixId: string) {
  const markup = renderToStaticMarkup(
    <FixScreen data={fixView(d, check, fixId, { plan: 'pro' })} />,
  );
  // The lede lines are the verdict card's paragraphs, after its heading row.
  const card = new JSDOM(markup).window.document.querySelector('h1')!.closest('section')!;
  return [...card.querySelectorAll(':scope > p')];
}

describe('the fix page’s lede names pages as code', () => {
  it('the built site has fixes whose context names pages between backticks', () => {
    expect(backticked.length).toBeGreaterThan(0);
  });

  it.each(backticked.map((f) => [f.type, f.id, f] as const))(
    '%s (%s): no literal backtick, and what was between backticks is in a <code>, in order',
    (_type, id, f) => {
      const ps = ledes(id);
      for (const p of ps) expect(p.textContent).not.toContain('`');
      const codes = ps.flatMap((p) => [...p.querySelectorAll('code')].map((c) => c.textContent));
      expect(codes).toEqual(quoted(packetParagraph(f.packet!)));
      expect(codes.length).toBeGreaterThan(0);
    },
  );
});

describe('codeSpans', () => {
  it('splits paired backticks into text and code, in order', () => {
    expect(codeSpans('Failing pages: `https://a.test/x`, `https://a.test/y` and 2 more.')).toEqual([
      { code: false, text: 'Failing pages: ' },
      { code: true, text: 'https://a.test/x' },
      { code: false, text: ', ' },
      { code: true, text: 'https://a.test/y' },
      { code: false, text: ' and 2 more.' },
    ]);
  });

  it('leaves a line with an unpaired backtick as it is', () => {
    expect(codeSpans('one ` alone')).toEqual([{ code: false, text: 'one ` alone' }]);
  });

  it('leaves a line with no backtick as one text span', () => {
    expect(codeSpans('plain')).toEqual([{ code: false, text: 'plain' }]);
  });
});
