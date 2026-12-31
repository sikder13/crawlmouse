import { describe, it, expect } from 'vitest';
import { JSDOM } from 'jsdom';
import { renderToStaticMarkup } from 'react-dom/server';
import { KeepBar } from '../../components/v2/screens/result/KeepBar';
import { SiteFooter } from '../../components/v2/SiteFooter';
import {
  FOOTER_COLUMNS,
  FOOTER_COPY,
  FOOTER_SOCIAL,
  MARKETING_NAV,
  SUPPORT_EMAIL,
  isGroup,
} from '../../components/v2/footer-links';
import { RESULT_PREVIEWS } from '../../app/(v2-preview)/v2-preview/_preview/screens';
import { COPY_CHANGES } from '../../lib/v2/copy-registry';
import { findCheck, fixture } from '../../lib/v2/fixtures';
import { EDGE_PILL } from '../../lib/v2/sentences';
import { CHECKS } from '../../lib/v2/recordings';
import {
  expected,
  firstDifference,
  locked,
  lockedText,
  renderedText,
  splitAtKeep,
  squash,
  withoutShell,
} from './_lib/lock';
import { RESULT_NAMES, crawlElement, homeData, homeElement, resultElement } from './_lib/screens';
import { crawlProps } from '../../app/(v2-preview)/v2-preview/_preview/CrawlPreview';
import { CrawlScreen } from '../../components/v2/screens/crawl/CrawlScreen';

/** The header navigation's text, built from the map: each label, and a group's items after it. */
const navFromMap = () =>
  MARKETING_NAV.flatMap((e) => (isGroup(e) ? [e.label, ...e.items.map((i) => i.label)] : [e.label]))
    .join('')
    .replace(/\s+/g, '');

/** The footer's visible text, built from the map and its copy, in reading order. */
const footerFromMap = () =>
  [
    'crawlmouse',
    FOOTER_COPY.line,
    FOOTER_COPY.company,
    SUPPORT_EMAIL,
    'Copy address',
    ...FOOTER_SOCIAL.map((l) => l.label),
    `© ${new Date().getFullYear()}`,
    ...FOOTER_COLUMNS.flatMap((c) => [c.title, ...c.items.map((i) => i.label)]),
  ]
    .join('')
    .replace(/\s+/g, '');

/**
 * The approved Home (note 057, `d1/research/home-a-hifi.html`), which replaces the Final-Home lock.
 * Its words are pinned where they are built (lib/v2/copy/home.ts, lib/v2/view/home-*.test.ts) and
 * its figures by perturbation.test.tsx; here, the shell and the page's primary actions.
 */
describe('the approved Home', () => {
  const html = renderToStaticMarkup(homeElement());

  it('marks as primary the two audit forms’ "Start the audit", the hero’s and the close’s', () => {
    const primaries = html.match(/<[^>]*data-v2-primary=""[^>]*>[^<]*/g) ?? [];
    expect(primaries).toHaveLength(2);
    for (const p of primaries) expect(p).toMatch(/>Start the audit$/);
  });

  it('renders the header navigation and the footer from footer-links.ts', () => {
    const [nav, footer] = withoutShell(html).cut;
    expect(renderedText(nav ?? '')).toBe(navFromMap());
    expect(renderedText(footer ?? '')).toBe(footerFromMap());
  });

  it('computes the share of words a crawler reads from the page’s own counts', () => {
    const page = homeData().story.words;
    const raw = findCheck(fixture('bad-site'), CHECKS.badFirstAudit);
    expect(raw.id).toBe(CHECKS.badFirstAudit);
    expect(renderedText(html)).toContain(
      `${page.botWords.toLocaleString('en-US')}words·${page.share}%`,
    );
  });
});

describe('Final-Result, the bad site', () => {
  const html = renderToStaticMarkup(resultElement('bad-site'));
  const data = RESULT_PREVIEWS['bad-site']();

  // d1/092: the one orange element moved from "Open the fix" to the free fix's "Copy as a prompt".
  it('has exactly one orange element: fix 1’s "Copy as a prompt" (rule 3, d1/092)', () => {
    const primaries = html.match(/<[^>]*data-v2-primary=""[^>]*>[^<]*/g) ?? [];
    expect(primaries).toHaveLength(1);
    expect(primaries[0]).toMatch(/>Copy as a prompt$/);
  });

  // The Final-Result and Final-Result-Dark body locks are retired: the overview is rebuilt to the
  // owner-approved d1/092 (notes 183, 185), whose layout the old screens no longer describe. The
  // contract is __tests__/v2/overview-r3.test.tsx, read from the view data (D1 note 187).

  it('registers each change to a locked screen under the kind its source names', () => {
    for (const screen of ['home', 'result', 'crawl'] as const) {
      expect(COPY_CHANGES.filter((c) => c.screen === screen).length, screen).toBeGreaterThan(0);
    }
    for (const c of COPY_CHANGES) {
      expect(c.source, `${c.screen}: ${c.locked}`).toMatch(
        c.kind === 'facts'
          ? /^FACTS /
          : c.kind === 'a11y'
            ? /^axe /
            : c.kind === 'ruling'
              ? /^(Owner ruling|CC-26 brief|CC-31 brief|V2R register)/
              : /^(The fixture|As on Home|The contract)/,
      );
    }
  });

  it('shows the locked keep bar copy, open and dismissed: same characters, same order', () => {
    const [, lockedBar] = splitAtKeep(locked('Final-Result.dc.html'), '<div id="keep"');
    const ifs = [...lockedBar.matchAll(/<sc-if [^>]*>([\s\S]*?)<\/sc-if>/g)].map((m) => m[1] ?? '');
    expect(ifs).toHaveLength(2);
    const bar = (state: 'open' | 'dismissed') =>
      renderedText(
        renderToStaticMarkup(
          <KeepBar domain={data.domain} expires={data.keptUntil!} initial={state} />,
        ),
      );
    expect(firstDifference(lockedText(`</helmet>${ifs[0]}</x-dc>`), bar('open'))).toBeNull();
    expect(firstDifference(lockedText(`</helmet>${ifs[1]}</x-dc>`), bar('dismissed'))).toBeNull();
  });

  // The locked-pill order is retired with the body lock above; overview-r3.test.tsx checks each
  // row's pill against its door in the view.

  it('ends with the site footer, after the keep bar, the same footer the shell renders', () => {
    const { cut } = withoutShell(html);
    expect(cut).toHaveLength(1);
    expect(renderedText(cut[0] ?? '')).toBe(footerFromMap());
    expect(html).toContain(renderToStaticMarkup(<SiteFooter />));
    expect(html.indexOf('<footer')).toBeGreaterThan(html.indexOf('<aside id="keep"'));
    expect(withoutShell(locked('Final-Result.dc.html')).cut).toEqual([]);
  });

  it('renders the keep bar hidden until the reader scrolls (scroll-gated)', () => {
    const initial = renderToStaticMarkup(<KeepBar domain="x.com" expires="26 Oct, 02:34 UTC" />);
    expect(initial).toContain('data-v2-keep="waiting"');
    expect(renderedText(initial)).toBe('');
  });

  it('reconciles the fix counts: rows, headline, pills and the doors all agree', () => {
    const fixes = data.fixes!;
    expect(fixes.rows.reduce((n, r) => n + r.count, 0)).toBe(fixes.total);
    expect(fixes.rows.filter((r) => r.open).length).toBe(fixes.open);
    expect(fixes.open + fixes.pro).toBe(fixes.total);
    const perDoor = data.doors.map((d) => {
      const open = /(\d+) fix(?:es)? open/.exec(d.footer);
      const pro = /(\d+) on Pro/.exec(d.footer);
      return [Number(open?.[1] ?? 0), Number(pro?.[1] ?? 0)];
    });
    expect(perDoor.reduce((n, [o]) => n + o!, 0)).toBe(fixes.open);
    expect(perDoor.reduce((n, [, p]) => n + p!, 0)).toBe(fixes.pro);
  });
});

describe('the other Result variants and states', () => {
  // Loading offers the reader nothing to do yet, and a result whose fixes move no grade recommends
  // none (S-653), so neither has an orange element; every other state has one, the reader's way
  // forward.
  it.each(RESULT_NAMES)('%s has the one orange element its reader can act on', (name) => {
    const html = renderToStaticMarkup(resultElement(name));
    expect(html.match(/data-v2-primary=""/g) ?? []).toHaveLength(
      name === 'loading' || name === 'no-gain' ? 0 : 1,
    );
  });

  it('says no fix moves a grade in the verdict and the first card, over the fixes it still lists', () => {
    const data = RESULT_PREVIEWS['no-gain']();
    if (data.state !== 'result') throw new Error('Not a result');
    expect(data.fixes!.total).toBeGreaterThan(0);
    expect(data.decision.verdict).toBe('No fix moves a grade.');
    expect(data.first).toMatchObject({ title: 'No fix moves a grade.', action: null });
    const html = renderToStaticMarkup(resultElement('no-gain'));
    expect(html.match(/No fix moves a grade\./g)).toHaveLength(2);
    expect(html).not.toContain('Copy as a prompt');
  });

  it('gives the first card the distinct title of its table row when two fixes share a title', () => {
    const data = RESULT_PREVIEWS['shared-title']();
    if (data.state !== 'result' || data.first.kind !== 'fix') throw new Error('No fix leads');
    const title = 'Server-render pages under /shop/ · template /products/{slug}';
    const doc = new JSDOM(renderToStaticMarkup(resultElement('shared-title'))).window.document;
    expect(doc.querySelector('#fix1 h2')?.textContent).toBe(title);
    const cells = [...doc.querySelectorAll('tbody td')].map((e) => e.textContent ?? '');
    expect(cells.filter((c) => c.startsWith(title))).toHaveLength(1);
    expect(cells.filter((c) => c.startsWith('Server-render pages under /shop/'))).toHaveLength(2);
  });

  it('shows the clean bill: no fixes table, every crawler with its evidence, no competitor number', () => {
    const html = renderToStaticMarkup(resultElement('clean'));
    const text = renderedText(html);
    expect(text).not.toContain('inorderofimpact');
    expect(html.match(/data-v2-verdict="allowed"/g)).toHaveLength(8);
    expect(html.match(/data-v2-evidence="declared"/g)).toHaveLength(2);
    const offer = /Isacompetitorthisreadable\?.*?Keepthisaudit,start14daysofPro/.exec(
      squash(new JSDOM(html).window.document.body.textContent ?? ''),
    );
    expect(offer).not.toBeNull();
    expect(offer![0].replace(/14days/g, '')).not.toMatch(/\d/);
    // Nobody has kept it, so watching has not started: the card offers to start it.
    expect(html.match(/<[^>]*data-v2-primary=""[^>]*>[^<]*/g)).toEqual([
      expect.stringMatching(/>Watch this site$/),
    ]);
  });

  /** The header's actions: each link's text, and its title when it has one. */
  const headerActions = (name: (typeof RESULT_NAMES)[number]) => {
    const doc = new JSDOM(renderToStaticMarkup(resultElement(name))).window.document;
    return [...doc.querySelectorAll('header a, header button')]
      .filter((e) => e.textContent !== 'crawlmouse')
      .map((e) =>
        e.getAttribute('title') ? `${e.textContent} (${e.getAttribute('title')})` : e.textContent,
      );
  };

  it('offers in its header what each state can do: share and re-run a result, re-run a failed or expired audit', () => {
    const share = (until: string) =>
      `Share with client (The link lasts as long as this audit: until ${until})`;
    expect(Object.fromEntries(RESULT_NAMES.map((n) => [n, headerActions(n)]))).toEqual({
      'bad-site': [share('26 Oct, 02:34 UTC'), 'Re-run, free', 'Log in'],
      'no-gain': [share('26 Oct, 02:34 UTC'), 'Re-run, free', 'Log in'],
      'shared-title': [share('26 Oct, 02:34 UTC'), 'Re-run, free', 'Log in'],
      clean: [share('28 Oct, 15:31 UTC'), 'Re-run, free', 'Log in'],
      // A kept result is read only by a member: Dashboard in place of Log in (CC-39 D2).
      // The result page's own label (d1/092 notes 183, 185), with r3b's Dashboard.
      challenged: ['Share with client', 'Re-run, free', 'Dashboard'],
      loading: ['Log in'],
      empty: ['Log in'],
      error: ['Log in'],
      expired: ['Log in'],
    });
  });

  it('says how long a share link lasts only on a result nobody has kept, and never as a fixed 24 hours', () => {
    for (const name of RESULT_NAMES) {
      expect(renderToStaticMarkup(resultElement(name)), name).not.toContain('24 hours');
    }
    const challenged = renderToStaticMarkup(resultElement('challenged'));
    expect(challenged).not.toContain('The link lasts');
  });

  it.each(['bad-site', 'clean', 'challenged'] as const)(
    '%s draws a coverage line on each of its doors, as the view gives it',
    (name) => {
      const data = RESULT_PREVIEWS[name]();
      if (data.state !== 'result') throw new Error('Not a result');
      const doc = new JSDOM(renderToStaticMarkup(resultElement(name))).window.document;
      const lines = [...doc.querySelectorAll('[data-v2-coverage]')].map((e) => e.textContent);
      expect(lines).toHaveLength(data.doors.length);
      data.doors.forEach((d, i) => {
        if ('read' in d.coverage) expect(lines[i]).toBe(d.coverage.read);
        else expect(lines[i]).toMatch(new RegExp(`^Tested ${d.coverage.pages.tested} of `));
      });
    },
  );

  it('withholds AI readability with the access range, and keeps Technical SEO', () => {
    const data = RESULT_PREVIEWS.challenged();
    expect(data.grades[0]).toMatchObject({ letter: 'C+', score: 67, withheld: false });
    expect(data.grades[1]).toMatchObject({ letter: null, score: null, withheld: true });
    expect(data.grades[1].summary).toContain('between 0 and 30 of 40');
    expect(data.doors[0]!.pill.label).toBe('blocks all automation');
    const html = renderToStaticMarkup(resultElement('challenged'));
    expect(html).toContain('data-v2-grade-withheld');
    expect(html).toContain('data-v2-evidence="observed"');
  });

  it('builds each state’s copy from its check', () => {
    expect(renderedText(renderToStaticMarkup(resultElement('empty')))).toContain(
      'queuedon2Nov2026,11:59UTC',
    );
    expect(renderedText(renderToStaticMarkup(resultElement('error')))).toContain(
      squash('robots.txt and the homepage both timed out behind the edge challenge'),
    );
    expect(renderedText(renderToStaticMarkup(resultElement('expired')))).toContain(
      'until28Oct2026,15:31UTC',
    );
  });
});

describe('Final-Crawl', () => {
  const at = (ms: string) => renderToStaticMarkup(crawlElement('bad-site', ms));

  // Running 3 (note 031) replaced the locked Final-Crawl drawing: what each moment says is pinned by
  // lib/v2/view/running.test.ts against the approved file; here, the page those words land in.
  const doc = (html: string) => new JSDOM(`<body>${html}</body>`).window.document;
  const counts = (d: Document) =>
    [...d.querySelectorAll('[data-v2-count]')].map((e) => e.textContent);
  const eyebrow = (d: Document) => d.querySelector('[data-v2-running] h1')?.previousElementSibling;

  it('is the Running 3 page at its moments: the eyebrow, the heading and the three counts', () => {
    const mid = doc(at('47000'));
    expect(eyebrow(mid)?.textContent).toBe('Step 3 of 6 · Every page');
    expect(mid.querySelector('h1')?.textContent).toBe('Checking example-outfitter.com');
    expect(counts(mid)).toEqual(['128', '412', '0:47']);
    const end = doc(at('end'));
    expect(eyebrow(end)?.textContent).toBe('Finished');
    expect(end.querySelector('h1')?.textContent).toBe(
      'The audit of example-outfitter.com finished in 2:11.',
    );
    expect(counts(end)).toEqual(['214', '779', '2:11']);
  });

  it('has one orange button at each moment: the email ask while it runs, the result once it ends', () => {
    const primary = (html: string) => html.match(/<[^>]*data-v2-primary=""[^>]*>[^<]*/g) ?? [];
    for (const ms of ['3000', '47000', '128000']) {
      const running = primary(at(ms));
      expect(running, ms).toHaveLength(1);
      expect(running[0]).toMatch(/>Email me the result$/);
    }
    const end = primary(at('end'));
    expect(end).toHaveLength(1);
    expect(end[0]).toMatch(/>Open the result$/);
  });

  it('prints no percentage at any moment', () => {
    for (const ms of ['0', '3000', '20000', '47000', '70000', '128000', 'end']) {
      expect(renderedText(at(ms)), ms).not.toContain('%');
    }
  });

  it('stops saying the audit is running once it has ended', () => {
    const running = renderedText(at('47000'));
    const saysRunning = ['Cancel this audit', 'If you leave this page', 'Email me the result'].map(
      squash,
    );
    for (const said of saysRunning) expect(running).toContain(said);
    for (const name of ['bad-site', 'challenged-site'] as const) {
      const end = renderedText(renderToStaticMarkup(crawlElement(name, 'end')));
      for (const said of saysRunning) expect(end, `${name}: ${said}`).not.toContain(said);
      expect(end).toContain(squash('See the result'));
    }
  });

  it('marks the step it is on while it runs, and every step done once it has finished', () => {
    const steps = (d: Document) => [...d.querySelectorAll('ol[aria-label="Steps"] > li')];
    const mid = steps(doc(at('47000')));
    expect(mid).toHaveLength(6);
    const now = mid.filter((li) => li.getAttribute('aria-current') === 'step');
    expect(now.map((li) => li.textContent)).toEqual([expect.stringContaining('Every page')]);
    const end = steps(doc(at('end')));
    expect(end.filter((li) => li.hasAttribute('aria-current'))).toHaveLength(0);
    for (const li of end) expect(li.textContent).toContain('(done)');
  });

  it('graded but not yet ended: no grade shown or announced until it ends', () => {
    const props = crawlProps('bad-site', { at: 'end' });
    const events = props.recording.events.filter((e) => e.type !== 'ended');
    const at = events.at(-1)!.at_ms;
    expect(events.some((e) => e.type === 'graded')).toBe(true);
    const html = renderToStaticMarkup(
      <CrawlScreen {...props} recording={{ events, until_ms: at }} startAt={at} autoplay={false} />,
    );
    const d = doc(html);
    expect(d.querySelector('[data-v2-announce]')?.textContent).toBe('');
    expect(d.querySelector('[data-v2-ending]')).toBeNull();
    expect(html).not.toContain('data-v2-grade=""');
    expect(renderedText(html)).toContain(squash('Cancel this audit'));
  });

  it('a stream that fails after its grades landed says it stopped, and shows none of them', () => {
    const props = crawlProps('bad-site', { at: 'end' });
    const events = props.recording.events.map((e) =>
      e.type === 'ended' ? { ...e, status: 'failed' as const } : e,
    );
    expect(events.some((e) => e.type === 'graded')).toBe(true);
    const html = renderToStaticMarkup(
      <CrawlScreen {...props} recording={{ ...props.recording, events }} />,
    );
    const d = doc(html);
    expect(d.querySelector('[data-v2-announce]')?.textContent).toBe('Stopped in 2:11.');
    expect(d.querySelector('[data-v2-ending]')?.getAttribute('data-v2-ending')).toBe('failed');
    expect(html).not.toContain('data-v2-grade=""');
    expect(eyebrow(d)?.textContent).toBe('Stopped');
    expect(renderedText(html)).toContain(squash('so nothing was graded.'));
  });

  it('a stream that stops before grading says so, with no grade and nothing left running', () => {
    const props = crawlProps('bad-site', { at: '115000' });
    const stop = 115_001;
    const events = [
      ...props.recording.events.filter((e) => e.at_ms <= 115_000),
      { type: 'ended', at_ms: stop, status: 'failed' },
    ] as typeof props.recording.events;
    const html = renderToStaticMarkup(
      <CrawlScreen
        {...props}
        recording={{ events, until_ms: stop }}
        startAt={stop}
        autoplay={false}
      />,
    );
    const d = doc(html);
    expect(d.querySelector('[data-v2-announce]')?.textContent).toBe('Stopped in 1:55.');
    expect(eyebrow(d)?.textContent).toBe('Stopped');
    expect(html).not.toContain('data-v2-grade=""');
    expect(renderedText(html)).not.toContain(squash('Cancel this audit'));
  });

  it('announces the grades once they land, to a screen reader as to the eye', () => {
    const status = (html: string) =>
      new JSDOM(`<body>${html}</body>`).window.document.querySelector('[data-v2-announce]');
    expect(status(at('47000'))?.textContent).toBe('');
    const said = status(at('end'))?.textContent ?? '';
    expect(said).toContain('Finished in 2:11');
    expect(said).toContain('Technical SEO B, 79 of 100');
    expect(said).toContain('AI readability D, 41 of 100');
    const withheld = status(renderToStaticMarkup(crawlElement('challenged-site', 'end')));
    expect(withheld?.textContent).toContain('AI readability withheld');
  });

  it('reveals the grades once, at the end, in place of the email ask', () => {
    expect(at('125000')).not.toContain('See the full result');
    const end = at('end');
    expect(end).toContain('data-v2-grade=""');
    expect(end).not.toContain('Email me the result');
  });
});

describe('the edge that blocks all automation, as rendered', () => {
  it('is said in the access pill’s wording on the challenged pages, crawler cells included', () => {
    for (const html of [
      renderToStaticMarkup(resultElement('challenged')),
      renderToStaticMarkup(crawlElement('challenged-site', 'end')),
    ]) {
      expect(html).toContain(EDGE_PILL);
      expect(html).not.toMatch(/\brefused\b|lets through|challenges every|whoever we said/);
    }
  });
});

describe('the copy registry', () => {
  it('names a source for every change, and changes something', () => {
    for (const c of COPY_CHANGES) {
      expect(c.source.length, c.locked).toBeGreaterThan(5);
      expect(squash(c.locked)).not.toBe(squash(c.rendered));
    }
  });
});
