/**
 * The help centre and the sprint's switches: the article on a blocked crawler says how long after a
 * first read the second one comes, which differs while incidents are on for everyone
 * (`sprintPublic`). With every switch off, or at `preview`, the articles are the recorded ones.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HelpArticleScreen } from '../../../components/v2/screens/help/HelpScreens';
import { sprintPublic } from '../sprint-flags';
import { NO_SPRINT } from '../sprint-public';
import { HELP_SLUGS } from './questions';
import { helpArticleView, type HelpArticleView } from './view';

const SLUG = 'crawler-shown-as-blocked';
const ALL_ON = sprintPublic({
  V2_MONITORING_ENGINE: '1',
  V2_MONITORING_UI: '1',
  V2_INCIDENT_ALERTS: '1',
});
const paragraphs = (v: HelpArticleView) =>
  v.blocks.flatMap((b) =>
    b.kind === 'paragraph' ? [b.sentences.map((s) => s.text).join(' ')] : [],
  );

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe('the help centre with every sprint switch off', () => {
  it('the article and its page are the recorded ones', () => {
    // The page's footer prints the year it is rendered in: the recording's, whatever today is.
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-31T12:00:00Z') });
    const view = helpArticleView(SLUG);
    expect(view).toMatchSnapshot();
    expect(renderToStaticMarkup(<HelpArticleScreen data={view} />)).toMatchSnapshot();
  });
  it.each([undefined, '', '0', 'preview'])('the switches at %j change no article', (value) => {
    const on = sprintPublic({ V2_MONITORING_ENGINE: value, V2_INCIDENT_ALERTS: value });
    for (const slug of HELP_SLUGS) expect(helpArticleView(slug, on)).toEqual(helpArticleView(slug));
  });
});

describe('the help centre with incidents on for everyone', () => {
  it('says when the second read comes on each plan, and changes nothing else', () => {
    const was = paragraphs(helpArticleView(SLUG));
    const now = paragraphs(helpArticleView(SLUG, ALL_ON));
    const at = was.findIndex((t) => t.startsWith('Before an alert about a crawler is sent'));
    expect(now[at]).toBe(
      'Before an alert about a crawler is sent, we read the site again: two minutes later on Pro and Agency, and ten minutes after the check on Free. We send it only if that second look sees the same. If we could not read it again, Pro and Agency get no alert from that look, and an alert on Free says so. Both reads come from the same servers, so the second read rules out a passing answer, such as a timeout or a challenge page, but not a rule that refuses our servers alone.',
    );
    expect(now.map((t, i) => (i === at ? was[at] : t))).toEqual(was);
    for (const slug of HELP_SLUGS.filter((s) => s !== SLUG))
      expect(helpArticleView(slug, ALL_ON)).toEqual(helpArticleView(slug));
  });

  it('waits for incidents, not for the daily watch', () => {
    expect(helpArticleView(SLUG, { ...NO_SPRINT, dailyWatch: true })).toEqual(
      helpArticleView(SLUG),
    );
  });

  it('the page reads the switches: at 1 it says so, at `preview` it does not', async () => {
    vi.stubEnv('V2_CHECKS_PUBLIC', '1');
    vi.stubEnv('V2_MONITORING_ENGINE', '1');
    const { default: Page } = await import('../../../app/help/[slug]/page');
    for (const [value, shown] of [
      ['1', true],
      ['preview', false],
    ] as const) {
      vi.stubEnv('V2_INCIDENT_ALERTS', value);
      const html = renderToStaticMarkup(await Page({ params: Promise.resolve({ slug: SLUG }) }));
      expect(html.includes('two minutes later on Pro and Agency'), value).toBe(shown);
    }
  });
});
