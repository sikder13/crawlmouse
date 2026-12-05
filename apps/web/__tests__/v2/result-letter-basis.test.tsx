/**
 * The Result screen draws what the AI letter is from under its card (CTO notes 058 and 061), as an
 * addition to the locked screen, only when the grade's total is not from every part (`total_from`).
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { AiReadability, Check } from '@crawlmouse/types/v2';
import { ResultScreen } from '../../components/v2/screens/result/ResultScreen';
import { AuditPageProvider } from '../../components/v2/screens/result/AuditPage';
import { auditPage } from '../../app/audit/[id]/_lib/page-data';
import { fixture } from '../../lib/v2/fixtures';
import { CHECKS } from '../../lib/v2/recordings';
import { aiLetterBasis } from '../../lib/v2/sentences';
import { resultView } from '../../lib/v2/view/result';

const NO_MAP = { nodes: [], positions: {} };
const ID = CHECKS.cleanFirstAudit;

/** The clean site's letter from three parts: 40 + 29 + 10 = 79 of 80, × 100/80 = 98.75. */
function threePart(c: Check): AiReadability {
  const ai = c.ai_readability as Extract<AiReadability, { withheld: false }>;
  return { ...ai, total: 98.75, grade: 'A', total_from: { access: 40, readable: 30, signals: 10 } };
}

function html(edit: (c: Check) => void = () => {}) {
  const d = structuredClone(fixture('clean-site'));
  edit(d.checks.find((c) => c.id === ID)!);
  const v = resultView(d, ID, { map: NO_MAP });
  return renderToStaticMarkup(
    <AuditPageProvider page={auditPage(ID, 'result')}>
      <ResultScreen data={v} checkId={ID} />
    </AuditPageProvider>,
  );
}

describe('the AI letter’s line on the Result screen', () => {
  it('is drawn as an addition, with the sentence the record gives, when the letter is from three parts', () => {
    let line = '';
    const out = html((c) => {
      c.ai_readability = threePart(c);
      line = aiLetterBasis(c.ai_readability)!;
    });
    expect(line).toMatch(/^From crawler access/);
    expect(out).toMatch(
      new RegExp(`<p[^>]*data-v2-addition=""[^>]*data-v2-letter-basis=""[^>]*>${line}</p>`),
    );
  });

  it('is not drawn for a letter from all four parts', () => {
    expect(html()).not.toContain('data-v2-letter-basis');
  });
});
