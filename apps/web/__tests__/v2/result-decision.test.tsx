/**
 * S-12: the decision-first first screen, rendered per state (top finding, healthy, partial, tiny
 * sample). What the reader meets first, in this order: the verdict with its confidence label, the
 * coverage line, the AI crawler access strip; then the top finding's evidence snippet and controls.
 * The 360 px and 1280 px layout is held by the stylesheet checks at the foot.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { auditPage } from '../../app/audit/[id]/_lib/page-data';
import { coverageText } from '../../components/v2/CoverageLine';
import { AuditPageProvider } from '../../components/v2/screens/result/AuditPage';
import { FINDING_CONTROLS, ResultScreen } from '../../components/v2/screens/result/ResultScreen';
import { findCheck, fixture } from '../../lib/v2/fixtures';
import { CHECKS } from '../../lib/v2/recordings';
import { isAi } from '../../lib/v2/sentences';
import { resultView, type ResultView } from '../../lib/v2/view/result';

const NO_MAP = { nodes: [], positions: {} };

function dom(v: ResultView, id: string) {
  const markup = renderToStaticMarkup(
    <AuditPageProvider page={auditPage(id, 'result')}>
      <ResultScreen data={v} checkId={id} />
    </AuditPageProvider>,
  );
  return new JSDOM(`<body>${markup}</body>`).window.document;
}

const text = (el: Element | null) => el?.textContent?.replace(/\s+/g, ' ').trim() ?? null;

describe('top finding', () => {
  const id = CHECKS.badFirstAudit;
  const v = resultView(fixture('bad-site'), id, { map: NO_MAP, fixHref: (f) => `/fix/${f}` });
  const doc = dom(v, id);
  const block = doc.querySelector('[data-v2-decision]')!;

  it('leads the hero: the verdict comes straight after the headline', () => {
    expect(doc.querySelector('h1')!.nextElementSibling).toBe(block);
  });

  it('the verdict names the top finding, with its confidence label', () => {
    if (v.first.kind !== 'fix') throw new Error('expected a fix');
    expect(text(block.querySelector('[data-v2-verdict]'))).toBe(
      `The most important confirmed finding: ${v.first.title}`.replace(/`/g, ''),
    );
    expect(text(block.querySelector('[data-v2-confidence]'))).toMatch(
      /^Confidence: (confirmed|likely)$/,
    );
  });

  it('the coverage line is the pages tested of the pages found', () => {
    expect(text(block.querySelector('[data-v2-decision-coverage]'))).toBe(
      coverageText(v.decision.coverage),
    );
  });

  it('the access strip has a cell per AI crawler, each a word and a shape', () => {
    const cells = [...block.querySelectorAll('[data-v2-access] li')];
    const ai = findCheck(fixture('bad-site'), id).crawlers.filter(isAi);
    expect(cells).toHaveLength(ai.length);
    for (const [i, cell] of cells.entries()) {
      expect(cell.textContent).toContain(ai[i]!.ua);
      expect(cell.querySelector('[data-v2-pill] svg')).not.toBeNull();
      expect(text(cell)).toMatch(/(allowed|blocked|challenged|not measured)$/);
    }
  });

  it('the finding card carries its evidence snippet and the ticket control', () => {
    if (v.first.kind !== 'fix') throw new Error('expected a fix');
    const card = doc.getElementById('fix1')!;
    const snippet = card.querySelector('[data-v2-evidence-snippet]');
    if (v.first.evidence) {
      expect(snippet!.querySelector('samp')!.textContent).toBe(v.first.evidence.output);
    } else {
      expect(snippet).toBeNull();
    }
    const controls = card.querySelector('[data-v2-finding-controls]')!;
    const ticket = [...controls.querySelectorAll('a')].find(
      (a) => a.textContent === FINDING_CONTROLS.ticket,
    )!;
    expect(ticket.getAttribute('href')).toBe(v.first.href);
  });

  it('draws no control that does nothing (issue #594, A4)', () => {
    const card = doc.getElementById('fix1')!;
    expect(card.querySelectorAll('button[disabled]')).toHaveLength(0);
    expect(text(card)).not.toMatch(/Mark as intentional|Retest|not available yet/);
  });

  it('says the fix first and folds the command, closed (issue #594, A2)', () => {
    if (v.first.kind !== 'fix') throw new Error('expected a fix');
    const card = doc.getElementById('fix1')!;
    const fold = card.querySelector('details[data-v2-check-fold]')!;
    expect(fold.hasAttribute('open')).toBe(false);
    expect(text(fold.querySelector('summary'))).toBe('Show the check');
    // Every command, step and exact check of the card is inside the fold.
    for (const raw of card.querySelectorAll('pre, samp, [data-v2-evidence-snippet]')) {
      expect(fold.contains(raw)).toBe(true);
    }
    const outside = card.cloneNode(true) as Element;
    outside.querySelector('details[data-v2-check-fold]')!.remove();
    expect(text(outside)).toContain(v.first.title.replace(/`/g, ''));
    expect(text(outside)).not.toMatch(/Exact check|curl /);
  });

  it('adds no second orange element (rule 3)', () => {
    expect(block.querySelectorAll('[data-v2-primary]')).toHaveLength(0);
    expect(doc.querySelectorAll('[data-v2-finding-controls] [data-v2-primary]')).toHaveLength(0);
  });
});

describe('healthy site', () => {
  const id = CHECKS.cleanFirstAudit;
  const v = resultView(fixture('clean-site'), id, { map: NO_MAP });
  const doc = dom(v, id);
  const block = doc.querySelector('[data-v2-decision]')!;

  it("says 'nothing material is wrong' with the coverage line", () => {
    expect(text(block.querySelector('[data-v2-verdict]'))).toBe('Nothing material is wrong.');
    expect(text(block.querySelector('[data-v2-decision-coverage]'))).toMatch(
      /^Tested \d[\d,]* of \d[\d,]* pages? across \d+ groups?$/,
    );
  });

  it('shows no fix cards: no fixes table, no fix card, no finding controls', () => {
    expect(doc.getElementById('fix1')).toBeNull();
    expect(doc.querySelector('[data-v2-finding-controls]')).toBeNull();
    expect(doc.querySelector('[data-v2-evidence-snippet]')).toBeNull();
    expect(doc.body.textContent).not.toMatch(/largest effect first/);
  });
});

describe('partial audit', () => {
  it('keeps the decision block, with the coverage the check holds', () => {
    const d = structuredClone(fixture('bad-site'));
    const id = CHECKS.badFirstAudit;
    const c = findCheck(d, id);
    c.status = 'partial';
    c.coverage = { ...c.coverage!, jobs: { crawl: true, crawler_tests: false } };
    const v = resultView(d, id, { map: NO_MAP });
    const block = dom(v, id).querySelector('[data-v2-decision]')!;
    expect(text(block.querySelector('[data-v2-verdict]'))).not.toBeNull();
    expect(text(block.querySelector('[data-v2-decision-coverage]'))).toBe(
      coverageText(v.decision.coverage),
    );
  });
});

describe('tiny sample', () => {
  it('is explained in plain words under the coverage line', () => {
    const d = structuredClone(fixture('clean-site'));
    const id = CHECKS.cleanFirstAudit;
    const c = findCheck(d, id);
    c.coverage = { ...c.coverage!, pages_sampled: 2 };
    const v = resultView(d, id, { map: NO_MAP });
    const block = dom(v, id).querySelector('[data-v2-decision]')!;
    const line = text(block.querySelector('[data-v2-small-sample]'));
    expect(line).toBe(v.decision.smallSample);
    expect(line).toMatch(/^We tested two pages, of the [\d,]+ we found\. A sample this small/);
    // Under the coverage line, which still gives the counts.
    expect(block.querySelector('[data-v2-small-sample]')!.previousElementSibling).toBe(
      block.querySelector('[data-v2-decision-coverage]')!.parentElement,
    );
  });

  it('a larger sample draws no such line', () => {
    const id = CHECKS.cleanFirstAudit;
    const v = resultView(fixture('clean-site'), id, { map: NO_MAP });
    expect(v.decision.coverage.tested).toBeGreaterThanOrEqual(5);
    expect(dom(v, id).querySelector('[data-v2-small-sample]')).toBeNull();
  });
});

/**
 * 360 px and 1280 px: the new blocks wrap rather than set a width. No rule of theirs names a
 * width, a min-width over 0 or a nowrap, and every long string (a crawler token, a command, a
 * URL in the verdict) may break. No rule reserves or animates a height, so nothing shifts (CLS).
 */
describe('the decision stylesheet at 360 px and 1280 px', () => {
  const css = readFileSync(
    join(__dirname, '../../components/v2/screens/result/ResultScreen.module.css'),
    'utf8',
  );
  const NEW = [
    'decision',
    'verdict',
    'decisionMeta',
    'decisionNote',
    'access',
    'accessCell',
    'accessUa',
    'evidence',
    'evidenceLabel',
    'evidenceCommand',
    'evidenceOutput',
    'controls',
  ];
  const rule = (name: string) => {
    const m = new RegExp(`\\n\\.${name} \\{([^}]*)\\}`).exec(css);
    if (!m) throw new Error(`no rule .${name}`);
    return m[1]!;
  };

  it.each(NEW)('.%s sets no width, no nowrap, no height and no motion', (name) => {
    const body = rule(name);
    expect(body).not.toMatch(/(^|[^-])width\s*:/);
    expect(body).not.toMatch(/min-width\s*:\s*[1-9]/);
    expect(body).not.toMatch(/nowrap|transition|animation/);
    expect(body).not.toMatch(/(^|[\s;])(min-|max-)?height\s*:/);
  });

  it('the rows wrap and the long strings break', () => {
    for (const name of ['decisionMeta', 'access']) expect(rule(name)).toMatch(/flex-wrap: wrap/);
    for (const name of ['verdict', 'evidenceCommand', 'evidenceOutput']) {
      expect(rule(name)).toMatch(/overflow-wrap: anywhere/);
    }
  });

  it('draws no shadow, no gradient and no all-caps (rules 2 and 10)', () => {
    for (const name of NEW) {
      expect(rule(name)).not.toMatch(/shadow|gradient|text-transform/);
    }
  });
});
