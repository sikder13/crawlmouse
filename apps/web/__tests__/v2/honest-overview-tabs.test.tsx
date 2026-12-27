/**
 * Issue #510: the overview and the Signals, Content and Links tabs say what the audit holds, and
 * agree with each other. One describe per acceptance criterion.
 */
import { FixSectionSchema } from '@crawlmouse/types/v2';
import { JSDOM } from 'jsdom';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { ResultScreen } from '../../components/v2/screens/result/ResultScreen';
import { ContentScreen } from '../../components/v2/screens/segment/ContentScreen';
import { LinksScreen } from '../../components/v2/screens/segment/LinksScreen';
import { SignalsScreen } from '../../components/v2/screens/segment/SignalsScreen';
import type { EntitlementClock } from '../../lib/entitlement-v2';
import { fixesAsOf } from '../../lib/v2/fixtures';
import type { FixPlan } from '../../lib/v2/view/free-fixes';
import { resultView } from '../../lib/v2/view/result';
import { contentView } from '../../lib/v2/view/segment/content';
import { sectionFixes } from '../../lib/v2/view/segment/fixes';
import { linksView } from '../../lib/v2/view/segment/links';
import { signalsView } from '../../lib/v2/view/segment/signals';
import { edited } from '../../lib/v2/view/segment/test-helpers';

vi.mock('server-only', () => ({}));
const { fixPlanOf } = await import('../../lib/v2/pipeline/load-for');

const dom = (node: ReactElement) =>
  new JSDOM(`<body>${renderToStaticMarkup(node)}</body>`).window.document;
const textOf = (el: Element | null | undefined) =>
  (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

/** The bad site's first audit, with its fix about question headings already live at it. */
const withHeadingsFix = (edit: Parameters<typeof edited>[1] = () => {}) =>
  edited('bad-site', (c, d) => {
    d.fixes.find((f) => f.type === 'no_question_headings')!.first_seen_check_id = c.id;
    edit(c, d);
  });

const NOW = new Date('2026-12-24T12:00:00Z');
const clock = (over: Partial<EntitlementClock>): EntitlementClock => ({
  state: 'free',
  tier: 'free',
  pastDueTier: null,
  pastDueSince: null,
  trialVariant: null,
  trialEndsAt: null,
  ...over,
});
const FREE = clock({});
const PAID = clock({ state: 'pro', tier: 'pro' });
const TRIAL = clock({
  state: 'pro_trial',
  tier: 'pro',
  trialVariant: 'no_card',
  trialEndsAt: new Date('2026-12-30T12:00:00Z'),
});

const overview = (plan: FixPlan, { d, id } = edited('bad-site')) =>
  resultView(d, id, { map: null, plan });

describe('1. "open free" is said to a Free account only', () => {
  const page = (account: EntitlementClock) =>
    textOf(dom(<ResultScreen data={overview(fixPlanOf(account, NOW))} />).body);

  it.each([
    ['paid', PAID],
    ['trial', TRIAL],
  ])('a %s account sees how many are open, and no "free"', (_name, account) => {
    const { d, check } = edited('bad-site');
    const out = page(account);
    expect(out).toContain(`${fixesAsOf(d, check).length} open`);
    expect(out).not.toMatch(/open,? free/);
    expect(out).toContain('The steps and the evidence are open.');
  });

  it('a Free account sees the badge, with what Pro adds', () => {
    const { d, check } = edited('bad-site');
    const out = page(FREE);
    expect(out).toContain(`3 open free · ${fixesAsOf(d, check).length - 3} with Pro`);
    expect(out).toContain('The steps and the evidence are open, free.');
  });
});

describe('2. an experimental finding is labelled apart from a confirmed fix', () => {
  const LABEL = 'experimental hypothesis';
  const { d, id, check } = withHeadingsFix();
  const live = fixesAsOf(d, check);
  const experimental = live.filter((f) => f.recommendation_class === 'experimental');
  const confirmed = live.filter((f) => f.recommendation_class === 'confirmed_defect');
  /** The label in the one row that names `title`. */
  const tagsBeside = (doc: Document, rows: string, title: string) => {
    const row = [...doc.querySelectorAll(rows)].filter((r) => textOf(r).includes(title));
    expect(row, title).toHaveLength(1);
    return [...row[0]!.querySelectorAll('[data-v2-recommendation]')].map(textOf);
  };

  it('the audit holds both', () => {
    expect(experimental.length).toBeGreaterThan(0);
    expect(confirmed.length).toBeGreaterThan(0);
  });

  it('on the overview, every fix open: the label is on the experimental rows alone', () => {
    const doc = dom(<ResultScreen data={overview('pro', { d, id, check })} />);
    for (const f of experimental)
      expect(tagsBeside(doc, 'tbody tr', f.title), f.title).toEqual([LABEL]);
    for (const f of confirmed) expect(tagsBeside(doc, 'tbody tr', f.title), f.title).toEqual([]);
  });

  it('on the Free overview, the rows together label each experimental finding, a grouped one too', () => {
    const data = overview('free', { d, id, check });
    const rows = data.fixes!.rows;
    expect(rows.reduce((n, r) => n + r.experimental, 0)).toBe(experimental.length);
    expect(rows.find((r) => r.count > 1)!.experimental).toBeGreaterThan(0);
    const doc = dom(<ResultScreen data={data} />);
    const tags = [...doc.querySelectorAll('tbody [data-v2-recommendation]')].map(textOf);
    expect(tags).toEqual(
      rows
        .filter((r) => r.experimental)
        .map((r) => (r.count > 1 ? `${LABEL} × ${r.experimental}` : LABEL)),
    );
  });

  it('on Content, a locked experimental fix has the label and a locked documented one does not', () => {
    const doc = dom(<ContentScreen data={contentView(d, id)} />);
    const here = live.filter((f) => f.section === 'content');
    expect(new Set(here.map((f) => f.recommendation_class)).size).toBeGreaterThan(1);
    const tags = [...doc.querySelectorAll('[data-v2-pro-fix] [data-v2-recommendation]')];
    expect(tags.length).toBeGreaterThan(0);
    for (const t of tags) expect(textOf(t)).toMatch(new RegExp(`^${LABEL}`));
    const first = here.find((f) => f.recommendation_class === 'experimental')!;
    expect(tagsBeside(doc, '[data-v2-pro-fix]', first.title)).toEqual([LABEL]);
  });

  it('on Signals, the experimental signals are labelled in the Watching fold, and no counting one is', () => {
    const data = signalsView(d, id);
    const doc = dom(<SignalsScreen data={data} />);
    const tags = [...doc.querySelectorAll('[data-v2-recommendation]')];
    expect(tags.map(textOf)).toEqual(
      data.rows.filter((r) => r.recommendation.cls === 'experimental').map(() => LABEL),
    );
    for (const t of tags) expect(t.closest('[data-v2-seen-no-effect]')).not.toBeNull();
  });
});

describe('3. the counts agree across the overview, the tabs and the fixes', () => {
  const cases = (['bad-site', 'clean-site', 'challenged-site', 'built-site'] as const).flatMap(
    (name) => (['free', 'pro'] as const).map((plan) => [name, plan] as const),
  );

  it.each(cases)('%s on the %s plan', (name, plan) => {
    const { d, id, check } = edited(name);
    const live = fixesAsOf(d, check);
    const open = plan === 'pro' ? live.length : Math.min(3, live.length);
    const view = resultView(d, id, { map: null, plan });

    // The overview's heading, badge and rows, against the audit's live fixes.
    expect(view.fixes?.total ?? 0).toBe(live.length);
    expect(view.fixes?.open ?? 0).toBe(open);
    expect(view.fixes?.pro ?? 0).toBe(live.length - open);
    expect((view.fixes?.rows ?? []).reduce((n, r) => n + r.count, 0)).toBe(live.length);

    // The tabs, one by one against the live fixes of their section, and against their doors.
    const door = {
      crawler_access: 'Crawler access',
      without_js: 'Readable without JavaScript',
      structure: 'Site structure',
      content: 'Content an answer engine can quote',
    };
    let openInTabs = 0;
    for (const section of FixSectionSchema.options) {
      const tab = sectionFixes(d, check, section, plan);
      expect(tab.open.length + tab.proCount, section).toBe(
        live.filter((f) => f.section === section).length,
      );
      expect(
        tab.pro.reduce((n, r) => n + r.count, 0),
        section,
      ).toBe(tab.proCount);
      openInTabs += tab.open.length;
      const { footer } = view.doors.find((x) => x.title === door[section])!;
      expect(Number(/(\d+) fix(?:es)? open/.exec(footer)?.[1] ?? 0), section).toBe(tab.open.length);
      expect(Number(/(\d+) on Pro/.exec(footer)?.[1] ?? 0), section).toBe(tab.proCount);
    }
    expect(openInTabs).toBe(open);

    // Signals: the door, the tab's headline and pill, and the link that leads to the tab.
    const signals = signalsView(d, id, { plan });
    const signalsDoor = view.doors.find((x) => x.title === 'Agent-readiness signals')!;
    expect(`${signalsDoor.pill.label}.`).toBe(signals.headline.title);
    const content = contentView(d, id, { plan });
    expect(content.frame.next.label).toBe(
      `Next: Agent-readiness signals · ${signals.headline.pill.label}`,
    );

    // Links: the door's pill is the tab's.
    const linksDoor = view.doors.find((x) => x.title === 'Broken links and page basics')!;
    // With no page recorded the tab draws no pill, and its headline says what the door's pill does.
    const links = linksView(d, id, { plan });
    if (links.headline.pill) expect(links.headline.pill).toEqual(linksDoor.pill);
    else expect(links.headline.title).toContain(linksDoor.pill.label);
  });
});

describe('4. no "not checked yet" line contradicts the fixes', () => {
  const NOT_YET = /not checked yet/;
  const links = (s: ReturnType<typeof edited>) => ({
    text: textOf(dom(<LinksScreen data={linksView(s.d, s.id)} />).body),
    fixes: fixesAsOf(s.d, s.check).map((f) => f.type),
  });

  it('with a live fix about headings, Links gives the count of the check behind it', () => {
    const s = withHeadingsFix();
    const rows = s.check.content!.checks.find((c) => c.check === 'question_headings')!.by_template;
    const sum = (k: 'passing' | 'total') => rows.reduce((n, r) => n + r[k], 0);
    const { text, fixes } = links(s);
    expect(fixes).toContain('no_question_headings');
    expect(text).not.toMatch(NOT_YET);
    expect(text).toContain(`${sum('passing')} of ${sum('total')} pages passed`);
  });

  it('with that fix live and no page read for the check, Links points to the fix', () => {
    const s = withHeadingsFix((c) => {
      c.content!.checks = c.content!.checks.filter((x) => x.check !== 'question_headings');
    });
    const { text, fixes } = links(s);
    expect(fixes).toContain('no_question_headings');
    expect(text).not.toMatch(NOT_YET);
    expect(text).toContain('The fix for headings is under Content.');
  });

  it('with no page read and no such fix, the line stands', () => {
    const { text, fixes } = links(edited('built-site'));
    expect(fixes).not.toContain('no_question_headings');
    expect(text).toMatch(NOT_YET);
  });
});

describe('5. the Signals heading matches the rows under it', () => {
  const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven'];
  const screen = (...args: Parameters<typeof edited>) => {
    const { d, id, check } = edited(...args);
    const doc = dom(<SignalsScreen data={signalsView(d, id)} />);
    const table = doc.querySelector('table[aria-label="Agent-readiness signals"]');
    return {
      headings: [...doc.querySelectorAll('h2')].map(textOf),
      rows: table?.querySelectorAll('tbody tr').length ?? 0,
      counting: check.signals.filter((s) => s.counts_toward_grade).length,
      fold: textOf(doc.querySelector('[data-v2-seen-no-effect]')),
      text: textOf(doc.body),
    };
  };

  it.each(['bad-site', 'clean-site', 'challenged-site', 'built-site'] as const)(
    '%s: it counts the rows, each a signal that counts',
    (name) => {
      const s = screen(name);
      expect(s.counting).toBeGreaterThan(1);
      expect(s.rows).toBe(s.counting);
      expect(s.headings).toContain(`The ${WORDS[s.rows]} signals that count`);
    },
  );

  it('one signal that counts: one row, in the singular', () => {
    const s = screen('bad-site', (c) => (c.signals[1]!.counts_toward_grade = false));
    expect(s.rows).toBe(1);
    expect(s.headings).toContain('The signal that counts');
  });

  it('none that counts: no table, no heading for one, and no claim that every one is present', () => {
    const s = screen('bad-site', (c) => c.signals.forEach((x) => (x.counts_toward_grade = false)));
    expect(s.rows).toBe(0);
    expect(s.headings.join()).not.toMatch(/that counts?/);
    expect(s.text).toContain('No signal counts towards the grade yet.');
    expect(s.text).not.toContain('Every signal that counts');
  });

  it('a signal the audit did not record is in the Watching fold, not under the heading', () => {
    expect(screen('clean-site').fold).toContain(
      'MCP server card Not tested: not checked in this audit.'.replace('card Not', 'cardNot'),
    );
  });

  it('a counting signal that could not be tested is named so, never called present or missing', () => {
    const s = screen('challenged-site');
    expect(s.text).not.toContain('Every signal that counts towards the grade is present.');
    expect(s.text).toContain('Not tested: Content Signals in robots.txt.');
    const one = screen('challenged-site', (c) => (c.signals[0]!.counts_toward_grade = false));
    expect(one.text).toContain('The one signal that counts was not tested.');
  });
});
