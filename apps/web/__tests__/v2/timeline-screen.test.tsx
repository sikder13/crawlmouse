/**
 * Issue #696: the Timeline screen as drawn, from its view model. The previews' records give each
 * state; the cases that need another record make their own.
 */
import { JSDOM } from 'jsdom';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  timelinePreview,
  type TimelinePreview,
} from '../../app/(v2-preview)/v2-preview/_preview/timeline';
import {
  LIMIT_SAID,
  TimelinePreviewScreen,
} from '../../app/(v2-preview)/v2-preview/_preview/timeline-screen';
import { NEWEST_DAYS, TimelineScreen } from '../../components/v2/screens/timeline/TimelineScreen';
import type { OpenIncident } from '../../lib/v2/account/timeline-read';
import {
  STRIP_DAYS,
  timelineView,
  type StripAccess,
  type TimelineEvent,
  type TimelineInput,
  type TimelineLook,
} from '../../lib/v2/view/timeline';
import {
  incidentShown,
  manualLooks,
  type TimelineScreenView,
} from '../../lib/v2/view/timeline-screen';

const draw = (data: TimelineScreenView) =>
  new JSDOM(renderToStaticMarkup(<TimelineScreen data={data} />)).window.document.querySelector(
    'main',
  )!;
const preview = (state: TimelinePreview) => draw(timelinePreview(state));
const text = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ');

const NOW = '2026-12-27T20:00:00.000Z';
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const event = (over: Partial<TimelineEvent> = {}): TimelineEvent => ({
  id: id(1),
  site_id: id(900),
  check_id: null,
  previous_check_id: null,
  detected_at: '2026-12-27T15:37:00.000Z',
  kind: 'changed',
  severity: null,
  summary: '/a: status 200 → 404',
  where: '/a',
  pages_affected: 1,
  ua: null,
  grade_deltas: [],
  cause: null,
  notified: null,
  source: 'daily_look',
  evidence: null,
  before: null,
  after: null,
  look_id: id(500),
  ...over,
});
const look = (over: Partial<TimelineLook> = {}): TimelineLook => ({
  id: id(500),
  kind: 'daily_look',
  started_at: '2026-12-27T11:00:00.000Z',
  finished_at: '2026-12-27T11:00:00.000Z',
  outcome: 'unchanged',
  read_count: 1,
  failed_count: 0,
  crawler_access: null,
  ...over,
});
/** The screen over records of the case's own, in the preview's frame. */
const screen = (over: Partial<TimelineInput>, incident: TimelineScreenView['incident'] = null) =>
  draw({
    ...timelinePreview('unchanged'),
    incident,
    view: timelineView({
      events: [],
      looks: [],
      deliveries: [],
      plan: 'pro',
      zone: 'America/New_York',
      now: NOW,
      ...over,
    }),
  });
const rows = (el: Element) =>
  [...el.querySelectorAll('table[aria-label="Day by day"] tbody tr')].map((r) => text(r));

describe('the headline', () => {
  it.each([
    ['unchanged', 'Nothing changed today.'],
    ['first', 'This is the first day of the timeline.'],
    ['unchecked', 'Not checked today.'],
  ] as const)('of %s says so, and asks for no action', (state, title) => {
    const el = preview(state);
    expect(text(el.querySelector('h1'))).toBe(title);
    expect(el.querySelector('[data-v2-situation]')!.getAttribute('data-v2-situation')).toBe(state);
    expect(el.querySelectorAll('[data-v2-primary]')).toHaveLength(0);
  });

  it('says how many changes a changed day has', () => {
    const el = screen({ events: [event(), event({ id: id(2), summary: '/b' })], looks: [look()] });
    expect(text(el.querySelector('h1'))).toBe('2 changes were found today.');
  });

  it('is the open incident, with the way to it, and still says how today went', () => {
    const el = preview('incident');
    expect(text(el.querySelector('h1'))).toBe(
      'GPTBot can no longer read any of your 20 watched pages.',
    );
    const [open, ...more] = el.querySelectorAll('[data-v2-primary]');
    expect(more).toEqual([]);
    expect(text(open)).toBe('Open the incident');
    expect(open!.getAttribute('href')).toBe('/alerts/00000000-0000-4000-8000-000000000800');
    expect(text(el.querySelector('[data-v2-situation]'))).toContain('1 change was found today.');
  });
});

describe('the incident shown', () => {
  const incident = (over: Partial<OpenIncident> = {}): OpenIncident => ({
    id: id(800),
    level: 'worth_knowing',
    opened_at: '2026-12-27T15:00:00.000Z',
    five_part: null,
    ...over,
  });

  it('is an urgent one before a newer one worth knowing, then the newest', () => {
    const urgent = incident({
      id: id(801),
      level: 'urgent',
      opened_at: '2026-12-01T00:00:00.000Z',
    });
    const newer = incident({ id: id(802), opened_at: '2026-12-27T16:00:00.000Z' });
    expect(incidentShown([incident(), newer, urgent], [])!.href).toBe(`/alerts/${id(801)}`);
    expect(incidentShown([incident(), newer], [])!.href).toBe(`/alerts/${id(802)}`);
    expect(incidentShown([], [])).toBeNull();
  });

  it('reads its change where its parts are missing, and says no more where that is too', () => {
    const its = event({ incident_id: id(800), summary: 'its own change' });
    expect(incidentShown([incident()], [event(), its])!.text).toBe('its own change');
    expect(incidentShown([incident()], [event()])!.text).toBe('An incident is open on this site.');
  });
});

describe('the days', () => {
  it('read "Not checked" on a day with no look, and not "Unchanged"', () => {
    const [today, yesterday, before] = rows(
      screen({
        looks: [
          look(),
          look({
            id: id(501),
            started_at: '2026-12-25T11:00:00.000Z',
            finished_at: '2026-12-25T11:00:00.000Z',
          }),
        ],
      }),
    );
    expect(today).toContain('Unchanged');
    expect(yesterday).toContain('Sat 26 Dec');
    expect(yesterday).toContain('Not checked');
    expect(yesterday).not.toContain('Unchanged');
    expect(before).toContain('Unchanged');
  });

  it('say "You pressed Check now" of a change a manual look found', () => {
    const el = screen({
      events: [event({ source: null })],
      looks: [look({ kind: 'manual_look', outcome: 'changed' })],
    });
    expect(rows(el)[0]).toContain('You pressed Check now');
  });

  it.each([
    [1, 'First check: 1 fix found'],
    [2, 'First check: 2 fixes found'],
  ])('call a site’s first full audit a first check, with %i found', (n, title) => {
    const events = Array.from({ length: n }, (_, i) =>
      event({
        id: id(i + 1),
        check_id: id(600),
        kind: 'opened',
        summary: `/found-${i + 1}`,
        source: null,
        look_id: null,
      }),
    );
    const el = screen({ events });
    expect(text(el.querySelector('h1'))).toBe(title);
    expect(el.querySelector('[data-v2-situation]')!.getAttribute('data-v2-situation')).toBe(
      'first',
    );
    const [today, ...more] = rows(el);
    expect(more).toEqual([]);
    for (const said of ['First check', 'Full audit', ...events.map((e) => e.summary)])
      expect(today).toContain(said);
    // The column "What changed" keeps its name; the day's result is not "Changed".
    expect(text(el)).not.toMatch(/Changed|found today/);

    const later = screen({ events: [{ ...events[0]!, previous_check_id: id(599) }] });
    expect(text(later.querySelector('h1'))).toBe('1 change was found today.');
    expect(rows(later)[0]).toContain('Changed');
  });

  it('are the newest first, with every earlier day one press away', () => {
    const data = timelinePreview('unchanged');
    const el = draw(data);
    const days = [...el.querySelectorAll('tbody th')]
      .map((th) => text(th))
      .filter((d) => /^\w{3} \d/.test(d));
    expect(days).toEqual(data.view!.rows.map((r) => r.day));
    expect(days.length).toBeGreaterThan(NEWEST_DAYS);
    expect(rows(el)).toHaveLength(NEWEST_DAYS);
    expect(text(el.querySelector('details > summary'))).toBe(
      `Show ${days.length - NEWEST_DAYS} earlier days`,
    );
    expect(text(el)).toContain('Pro keeps 90 days.');
  });
});

describe('the day a link names', () => {
  const data = timelinePreview('unchanged');
  const at = (n: number) =>
    draw({ ...data, opened: { day: data.view!.rows[n]!.day, anchor: 'change-x' } });

  it('carries the link’s anchor, and no other day does', () => {
    const el = at(3);
    expect(text(el.querySelector('#change-x'))).toBe(data.view!.rows[3]!.day);
    expect(el.querySelectorAll('[id^="change-"]')).toHaveLength(1);
    expect(el.querySelector('details[open]')).toBeNull();
    expect(draw(data).querySelector('[id^="change-"]')).toBeNull();
  });

  it('is in sight where it is one of the earlier days', () => {
    const day = at(NEWEST_DAYS + 1).querySelector('#change-x')!;
    expect(day.closest('details')!.hasAttribute('open')).toBe(true);
  });
});

describe('a day with many changes alike', () => {
  const today = () =>
    preview('repeated').querySelector('table[aria-label="Day by day"] tbody tr')!.children;

  it('says them in one sentence, with each of them one press away', () => {
    const cell = today()[2]!;
    const [fold, ...more] = cell.querySelectorAll('details');
    expect(more).toEqual([]);
    expect(fold!.hasAttribute('open')).toBe(false);
    expect(text(fold!.querySelector('summary'))).toBe('Show all 12');
    const each = [...fold!.querySelectorAll('li')].map((li) => text(li));
    expect(each).toHaveLength(12);
    expect(each[0]).toBe(
      'robots.txt rules for OAI-SearchBot changed: 1 rule added, 1 removed, read at 14:37 EST',
    );
    fold!.remove();
    expect(text(cell)).toContain(
      'robots.txt rules for OAI-SearchBot changed 12 times: 1 rule added, 1 removed each time, last read at 14:37 EST',
    );
  });

  it('says its messages in one line, with each of them one press away', () => {
    const fold = today()[4]!.querySelector('details')!;
    expect(text(fold.querySelector('summary'))).toBe('Show all 6');
    expect(fold.querySelectorAll('li')).toHaveLength(6);
    fold.remove();
    expect(text(today()[4])).toContain(
      'you@example-outfitter.com by email, 6 times, last at 14:37 EST',
    );
  });

  it('still counts each of them in the headline', () => {
    expect(text(preview('repeated').querySelector('h1'))).toBe('12 changes were found today.');
  });

  it('is drawn without a disclosure where nothing repeats', () => {
    expect(preview('incident').querySelectorAll('td details')).toHaveLength(0);
  });
});

describe('the crawler strip', () => {
  it('draws thirty days a crawler, oldest first, each named in words', () => {
    const el = preview('incident');
    const row = [...el.querySelectorAll('tbody tr')].find((r) =>
      text(r.querySelector('th')).startsWith('GPTBot'),
    )!;
    const marks = [...row.querySelectorAll('ol > li')];
    expect(marks).toHaveLength(STRIP_DAYS);
    expect(text(marks[0])).toBe('Sat 28 Nov: Allowed');
    expect(text(marks.at(-1))).toBe('Sun 27 Dec: Blocked');
    expect(text(marks.at(-7))).toBe('Mon 21 Dec: Not checked');
    expect(text(row.querySelector('td:last-child'))).toBe('Blocked');
  });

  it('dates the latest state when it is not today’s', () => {
    const el = preview('unchecked');
    const latest = [...el.querySelectorAll('ol')].map((ol) =>
      text(ol.closest('tr')!.querySelector('td:last-child')),
    );
    expect(new Set(latest)).toEqual(new Set(['Allowed on Sat 26 Dec']));
  });

  it('gives no two states the same shape', () => {
    const states: StripAccess[] = ['allowed', 'blocked', 'challenged', 'refused', 'not_checked'];
    const el = preview('incident');
    const shapes = states.map((s) => el.querySelector(`[data-v2-access="${s}"]`)!.innerHTML);
    expect(new Set(shapes).size).toBe(states.length);
  });

  it('says access has not been checked where no look says, and draws no marks', () => {
    const el = preview('first');
    expect(text(el)).toContain('Crawler access has not been checked in the last 30 days.');
    expect(text(el)).toContain('There are no day-by-day results yet.');
    expect(text(el)).not.toContain('results start on');
    expect(el.querySelectorAll('[data-v2-access]')).toHaveLength(0);
  });

  it('says when a new site’s results start, and draws its days alone', () => {
    const el = preview('started');
    expect(text(el)).toContain('Day-by-day results start on Wed 23 Dec.');
    expect(text(el)).toContain('The last 6 days, oldest on the left');
    const marks = [...el.querySelector('ol')!.children].map((li) => text(li));
    expect(marks).toHaveLength(6);
    expect(marks[0]).toBe('Tue 22 Dec: Allowed');
    expect(marks.at(-1)).toBe('Sun 27 Dec: Allowed');
  });

  it('says the results are full audits’ where no look has one, over the grid that shows them', () => {
    const el = screen({
      looks: [
        look(),
        look({
          id: id(501),
          started_at: '2026-12-26T11:00:00.000Z',
          finished_at: '2026-12-26T11:00:00.000Z',
        }),
      ],
      checks: [
        {
          id: id(600),
          site_id: id(900),
          status: 'finished',
          finished_at: '2026-12-27T15:00:00.000Z',
          crawlers: [{ ua: 'GPTBot', verdict: 'allowed' }],
        },
      ],
    });
    expect([...el.querySelector('ol')!.children].map((li) => text(li))).toEqual([
      'Sat 26 Dec: Not checked',
      'Sun 27 Dec: Allowed',
    ]);
    expect(text(el)).toContain(
      'Results from full audits; daily results start with the next daily look',
    );
    expect(text(el)).not.toContain('There are no day-by-day results yet.');
  });

  it('says over the grid how many days the table shows, where it draws the newest of them', () => {
    const el = preview('unchanged');
    expect(text(el)).toContain(
      'The last 30 of the 40 days below, oldest on the left and today on the right.',
    );
    expect(text(el)).toContain('Showing 40 of 90 days.');
  });

  it('marks a day by its worst result, and names the newest beside it', () => {
    const el = screen({
      looks: [
        look({
          kind: 'hourly_robots_day',
          finished_at: '2026-12-27T19:37:00.000Z',
          crawler_access: {
            'OAI-SearchBot': {
              blocked: ['2026-12-27T17:37:00.000Z', '2026-12-27T17:37:00.000Z'],
              allowed: ['2026-12-27T11:37:00.000Z', '2026-12-27T19:37:00.000Z'],
            },
          },
        }),
      ],
    });
    const row = el.querySelector('ol')!.closest('tr')!;
    expect(text(row.querySelector('ol > li:last-child'))).toBe('Sun 27 Dec: Blocked');
    expect(text(row.querySelector('td:last-child'))).toBe('Allowed');
  });

  it('says nothing of a start where the results fill the strip', () => {
    expect(text(preview('unchanged'))).not.toMatch(/Day-by-day results|day-by-day results/);
  });
});

describe('the robots.txt card', () => {
  it('shows the lines before and after, and names no cause', () => {
    const card = preview('incident').querySelector('article')!;
    expect(text(card)).toContain('robots.txt changed on Sun 27 Dec');
    const [before, after] = [...card.querySelectorAll('section')].map((s) =>
      [...s.querySelectorAll('li')].map((li) => text(li)),
    );
    expect(before).toEqual(['User-agent: GPTBot', 'Allow: /']);
    expect(after).toEqual(['User-agent: GPTBot', 'Disallow: /']);
    expect(card.querySelectorAll('dl, button, a')).toHaveLength(0);
  });

  it('is absent where robots.txt did not change', () => {
    expect(preview('unchanged').querySelector('article')).toBeNull();
  });

  it('never prints the hour stored in `where`', () => {
    expect(text(preview('incident'))).not.toContain('UTC read');
  });
});

describe('Free', () => {
  it('says its plan keeps no history, starts Pro with its one orange element, and leads to the plans', () => {
    const el = preview('free');
    expect(text(el.querySelector('h1'))).toBe('The Free plan keeps no history.');
    expect(el.querySelector('[data-v2-situation]')!.getAttribute('data-v2-situation')).toBe('free');
    expect(
      [...el.querySelectorAll('section a')].map((a) => [text(a), a.getAttribute('href')]),
    ).toEqual([
      ['Start 14 days of Pro', '/settings/plan'],
      ['Compare plans', '/pricing'],
    ]);
    expect([...el.querySelectorAll('[data-v2-primary]')].map(text)).toEqual([
      'Start 14 days of Pro',
    ]);
  });

  it('shows no history: no strip, robots.txt or days, whatever is passed', () => {
    const el = screen({ plan: 'free', events: [event()], looks: [look()] });
    expect(el.querySelectorAll('table, article, details')).toHaveLength(0);
    expect(text(el)).not.toContain('/a');
  });
});

describe('text from the site', () => {
  it.each([
    '<script>alert(1)</script>',
    '<img src=x onerror=alert(1)>',
    '<a href="javascript:alert(1)">read</a>',
    'javascript:alert(1)',
  ])('is drawn as text: %s', (evil) => {
    const el = screen(
      {
        events: [
          event({ summary: evil, where: 'robots.txt', ua: evil, before: [evil], after: [evil] }),
        ],
        looks: [look({ crawler_access: { [evil]: 'allowed' } })],
      },
      { text: evil, href: '/alerts/x' },
    );
    // The headline, the robots.txt card, the crawler and the day each show it whole.
    expect(text(el).split(evil).length - 1).toBeGreaterThanOrEqual(5);
    expect(el.querySelectorAll('script, img, [onerror]')).toHaveLength(0);
    expect(
      [...el.querySelectorAll('a')].filter((a) => /javascript/i.test(a.getAttribute('href') ?? '')),
    ).toEqual([]);
  });
});

describe('"Check now"', () => {
  const withControl = (state: TimelinePreview) =>
    new JSDOM(
      renderToStaticMarkup(<TimelinePreviewScreen state={state} />),
    ).window.document.querySelector('main')!;

  it.each([
    ['incident', ['Show', 'Check now']],
    ['unchanged', ['Show', 'Check now']],
    ['first', ['Show', 'Check now']],
    ['unchecked', ['Show', 'Check now']],
    ['limit', ['Show', 'Check now']],
    ['checking', ['Show', 'Checking…']],
    // Handed the control all the same: Free is not watched, and is not offered it.
    ['free', []],
  ] as const)('on %s: the buttons are %j, and no "Send to my developer"', (state, buttons) => {
    const el = withControl(state);
    expect(text(el)).not.toMatch(/send to my developer/i);
    expect([...el.querySelectorAll('button')].map((b) => text(b))).toEqual(buttons);
    expect(el.querySelectorAll('[data-v2-manual-look]')).toHaveLength(state === 'free' ? 0 : 1);
  });

  it('stands beside the site picker, above the headline', () => {
    const el = withControl('unchecked');
    const control = el.querySelector('[data-v2-manual-look]')!;
    expect(control.parentElement).toBe(el.querySelector('form')!.parentElement);
    expect(
      control.compareDocumentPosition(el.querySelector('h1')!) & 4, // DOCUMENT_POSITION_FOLLOWING
    ).toBe(4);
  });

  it('is there for an account with one site, which has no picker', () => {
    const data = timelinePreview('unchecked');
    const one = { ...data, site: { ...data.site!, options: data.site!.options.slice(0, 1) } };
    const html = renderToStaticMarkup(<TimelineScreen data={one} checkNow={<b>control</b>} />);
    const el = new JSDOM(html).window.document.querySelector('main')!;
    expect(el.querySelector('form')).toBeNull();
    expect(text(el.querySelector('b'))).toBe('control');
  });

  it('says what it is doing, and that the day’s looks are used, in its status line', () => {
    const line = (state: TimelinePreview) =>
      text(withControl(state).querySelector('[role=status]'));
    expect(line('unchecked')).toBe('');
    expect(line('checking')).toBe('Checking your site now.');
    expect(line('limit')).toBe(LIMIT_SAID);
  });

  it('finds the state of each manual look of the last 24 hours', () => {
    const at = '2026-12-27T19:00:00.000Z';
    const later = '2026-12-27T19:00:04.000Z';
    const manual = (n: number, over: Partial<TimelineLook>) =>
      look({ id: id(n), kind: 'manual_look', started_at: at, finished_at: later, ...over });
    expect(
      manualLooks(
        [
          manual(1, { outcome: 'failed', finished_at: at }),
          manual(2, { outcome: 'failed' }),
          manual(3, { outcome: 'refused' }),
          manual(4, { outcome: 'changed' }),
          manual(5, { outcome: 'unchanged' }),
          manual(6, { started_at: '2026-12-26T19:00:00.000Z' }),
          look({ id: id(7), started_at: at }),
        ],
        NOW,
      ),
    ).toEqual([
      { id: id(1), state: 'reading' },
      { id: id(2), state: 'failed' },
      { id: id(3), state: 'failed' },
      { id: id(4), state: 'changed' },
      { id: id(5), state: 'unchanged' },
    ]);
  });
});

describe('the watched pages link', () => {
  const link = (el: Element) =>
    [...el.querySelectorAll('a')].find((a) => text(a) === 'Watched pages');

  it('leads to the pages of the site shown, and is not there on Free', () => {
    const { id: site } = timelinePreview('unchanged').site!;
    expect(link(preview('unchanged'))!.getAttribute('href')).toBe(
      `/timeline/watched-pages?site=${site}`,
    );
    expect(link(preview('free'))).toBeUndefined();
  });

  it('adds nothing to the menu', () => {
    const { nav } = timelinePreview('unchanged').shell;
    expect(nav.filter((n) => /watched/i.test(`${n.label} ${n.href}`))).toEqual([]);
  });
});

describe('the site picker', () => {
  it('lists the account’s sites in the picker, the one shown chosen', () => {
    const select = preview('unchanged').querySelector('form select')!;
    expect([...select.querySelectorAll('option')].map((o) => text(o))).toEqual([
      'example-outfitter.com',
      'blog.example-outfitter.com',
    ]);
    expect(text(select.querySelector('option[selected]'))).toBe('example-outfitter.com');
    expect(select.closest('form')!.getAttribute('action')).toBe('/timeline');
  });
});
