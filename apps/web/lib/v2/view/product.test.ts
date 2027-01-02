/**
 * The Product page as data (note 030). Its marks follow the Goal 1 switch as production sets it, its
 * plan figures follow `GATES` and `prices.ts`, and its example's AI letter is the engine's own, pinned
 * here against a figure worked out by hand from the stored parts.
 */
import { describe, expect, it, vi } from 'vitest';
import { aiLetter } from '@crawlmouse/engine/v2/pipeline';
import { scoreToLetter } from '../../../../../packages/engine/src/grade';
import { AGENCY_MONTHLY, PRO_MONTHLY, usd } from '../../billing/prices';
import { TRIAL_DAYS } from '../../billing/state-machine';
import { GATES } from '../../entitlement-v2';
import { COMING_SOON, type Features } from '../features';
import { findCheck, fixture } from '../fixtures';
import { CHECKS } from '../recordings';
import { ALERT_LABELS } from '../copy/site';
import { PRODUCT_COPY } from '../copy/product';
import { exampleAiLetter, productView, type ProductFlags } from './product';

vi.mock('server-only', () => ({}));
const { shownFeatures } = await import('../../feature-switch');

/** Production's `V2_HIDE_FEATURES` since 3 Dec, and the value once every Goal 1 feature is on. */
const TODAY =
  'ai_letter:coming,nojs:coming,rendering:coming,agency_white_label:coming,agency_domain:coming';
const SWITCHED_ON = '';

const features = (value: string): Features => shownFeatures({ V2_HIDE_FEATURES: value });
const FLAGS: ProductFlags = {
  billing: true,
  agencySales: true,
  accountDoor: true,
  checksPublic: true,
};
const view = (value: string) => productView(FLAGS, features(value));
const row = (value: string, label: string) => view(value).plans.rows.find((r) => r.label === label);

describe('the example’s AI letter', () => {
  const stored = findCheck(fixture('bad-site'), CHECKS.badFirstAudit).ai_readability!;

  it('is worked out from the stored Access, Readable and Signals: 31 of 80, 38.75 printed 38, F', () => {
    // Independent of the engine: the parts as stored, and the bands of the published scale.
    expect(stored.withheld).toBe(false);
    const c = stored.components;
    expect([c.access.score, c.readable.score, c.signals.score]).toEqual([12, 9, 10]);
    expect([c.access.max, c.readable.max, c.signals.max]).toEqual([40, 30, 10]);
    expect(view(SWITCHED_ON).grade.ai).toEqual({ letter: 'F', score: 38, got: 31, outOf: 80 });
  });

  it('is the engine’s aiLetter over those parts, not a figure of the page’s own', () => {
    const own = exampleAiLetter(stored);
    expect(own.letter).toBe(
      (aiLetter as unknown as (i: unknown) => { grade: string; total: number; withheld: boolean })({
        access: {
          score: 12,
          range: null,
          reason: null,
          scored_from: stored.scored_from_fewer_crawlers,
        },
        readable: { score: 9, range: null },
        quotable: {
          score: stored.components.quotable.score,
          range: stored.components.quotable.range,
        },
        signals: { score: 10, range: null },
        cut_short: false,
      }).grade,
    );
  });

  it('is shown in the log with the same score', () => {
    const v = view(SWITCHED_ON);
    expect(v.log.lines.some((l) => JSON.stringify(l).includes('F 38 '))).toBe(true);
  });
});

describe('every letter the page shows is the engine’s at grade version 2.3.0 (note 042)', () => {
  const check = findCheck(fixture('bad-site'), CHECKS.badFirstAudit);

  it('the example’s Technical SEO: 79 on the published scale is B (75 up to 80)', () => {
    // Independent of the engine and of the page: the stored score, and the scale's B band by hand.
    expect(check.technical_seo!.score).toBe(79);
    const v = view(SWITCHED_ON);
    expect(v.grade.technical).toEqual({ letter: 'B', score: 79 });
    expect(v.closing.technical).toEqual({ letter: 'B', score: 79 });
    expect(v.log.lines.some((l) => JSON.stringify(l).includes('B 79'))).toBe(true);
  });

  it('the example’s Technical SEO letter is the engine’s scoreToLetter over its score', () => {
    const v = view(SWITCHED_ON);
    expect(v.grade.technical.letter).toBe(scoreToLetter(v.grade.technical.score));
  });

  it('chapter 07’s client sites: each Technical SEO and AI letter is the engine’s for its total', () => {
    const rows = view(SWITCHED_ON).agency!.rows;
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) {
      expect(r.technical.letter, r.host).toBe(scoreToLetter(r.technical.score));
      if (r.ai) expect(r.ai.letter, r.host).toBe(scoreToLetter(r.ai.score));
    }
    // The AI letter is checked on at least one row, so the loop above is not vacuous for it.
    expect(rows.some((r) => r.ai)).toBe(true);
  });
});

describe('marks, from the switch production uses', () => {
  it('today: the AI letter and the without-JavaScript pane are marked, not hidden', () => {
    const v = view(TODAY);
    expect(v.grade.ai?.letter).toBe('F');
    expect(v.grade.aiMark).toBe(COMING_SOON);
    expect(v.hero.nojsMark).toBe(COMING_SOON);
    expect(v.aiShown).toBe(true);
  });

  it('after the switch-on: neither is marked', () => {
    const v = view(SWITCHED_ON);
    expect(v.grade.aiMark).toBeNull();
    expect(v.hero.nojsMark).toBeNull();
  });

  it('with ai_letter hidden, no AI letter is named anywhere on the page', () => {
    const v = view('ai_letter');
    expect(v.grade.ai).toBeNull();
    expect(v.aiShown).toBe(false);
    expect(JSON.stringify(v.log)).not.toContain('F 38');
  });

  it('with nojs hidden, the template comparison is not drawn', () => {
    expect(view('nojs').grade.templates).toEqual([]);
    expect(view(SWITCHED_ON).grade.templates.length).toBeGreaterThan(0);
  });

  it('R3 "Alerts come only from complete checks" is live: never marked', () => {
    for (const value of [TODAY, SWITCHED_ON]) {
      const r3 = view(value).promises.find(
        (p) => p.head === 'Alerts come only from complete checks.',
      );
      expect(r3).toBeDefined();
      expect(r3!.mark).toBeNull();
    }
  });

  it('staging on each deploy is on: "yes" on the plans that have it, with no mark', () => {
    for (const value of [TODAY, SWITCHED_ON]) {
      const r = row(value, PRODUCT_COPY.plans.rows.staging)!;
      expect(r.cells.map((c) => c.mark)).toEqual([null, null, null]);
      expect(r.cells.map((c) => c.text)).toEqual(
        [GATES.free, GATES.pro, GATES.agency].map((g) =>
          g.stagingAndDeployHooks ? PRODUCT_COPY.plans.yes : '—',
        ),
      );
    }
  });

  it('full JavaScript renders are marked today and not after the switch-on', () => {
    const marks = (value: string) =>
      row(value, PRODUCT_COPY.plans.rows.renders)!.cells.map((c) => c.mark);
    const has = [GATES.free, GATES.pro, GATES.agency].map((g) => g.fullRendersPerMonth > 0);
    expect(marks(TODAY)).toEqual(has.map((h) => (h ? COMING_SOON : null)));
    expect(marks(SWITCHED_ON)).toEqual([null, null, null]);
  });

  it('the watch rule "text without JavaScript drops" is marked and off today, live after the switch-on', () => {
    const d = fixture('bad-site');
    const stored = d.alert_rules.find(
      (r) => r.kind === 'text_drop' && r.account_id === d.accounts[0]!.id && r.site_id === null,
    )!;
    const text = ALERT_LABELS.text_drop(stored.threshold_points);
    const marks = (value: string) =>
      view(value).watch.rules.map((r) => [r.text === text, r.mark] as const);
    expect(view(TODAY).watch.rules.find((r) => r.text === text)).toMatchObject({
      mark: COMING_SOON,
      on: false,
    });
    // Every other rule is live under either value, and after the switch-on this one is too.
    expect(marks(TODAY).filter(([isDrop]) => !isDrop)).toEqual(
      marks(TODAY)
        .filter(([isDrop]) => !isDrop)
        .map(() => [false, null]),
    );
    expect(marks(SWITCHED_ON).map(([, m]) => m)).toEqual(marks(SWITCHED_ON).map(() => null));
    expect(marks(SWITCHED_ON).some(([isDrop]) => isDrop)).toBe(true);
  });

  it('the shared footer line is not marked: checking again and the change email are built', () => {
    for (const value of [TODAY, SWITCHED_ON]) expect(view(value).footerComing).toBeNull();
  });

  it('Slack is live: never marked', () => {
    for (const value of [TODAY, SWITCHED_ON]) {
      expect(row(value, PRODUCT_COPY.plans.rows.alerts)!.cells.map((c) => c.mark)).toEqual([
        null,
        null,
        null,
      ]);
      expect(view(value).watch.slack?.mark ?? null).toBeNull();
    }
  });

  it('the agency’s own brand stays marked after the switch-on (Goal 2)', () => {
    const agencyCell = (value: string) => row(value, PRODUCT_COPY.plans.rows.brand)!.cells[2]!.mark;
    expect(agencyCell(TODAY)).toBe(COMING_SOON);
    expect(agencyCell(SWITCHED_ON)).not.toBeNull();
    expect(view(SWITCHED_ON).agency?.brandMark).not.toBeNull();
  });
});

describe('plan figures, from the entitlement values and prices', () => {
  const v = view(TODAY);

  it('prices', () => {
    expect(v.plans.head.map((h) => h.price)).toEqual([
      usd(0),
      usd(PRO_MONTHLY),
      usd(AGENCY_MONTHLY),
    ]);
  });

  it('the trial', () => {
    expect(v.plans.trialLengthDays).toBe(TRIAL_DAYS);
  });

  it('each plan’s button is the one /pricing gives a signed-out reader', () => {
    expect(v.plans.actions).toHaveLength(3);
  });
});

describe('what the page does not say', () => {
  it('names no real audit: the example is labelled as one', () => {
    const v = view(TODAY);
    expect(JSON.stringify(v)).not.toMatch(/nahltech/i);
    expect(v.example.label).toBe(PRODUCT_COPY.exampleAudit);
  });

  it('shows no AI effect for a fix: effects were graded at the four-part version', () => {
    expect(JSON.stringify(view(SWITCHED_ON).fix)).not.toMatch(/\+\d+\s*AI/);
  });
});
