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
import { incidentShown, type TimelineScreenView } from '../../lib/v2/view/timeline-screen';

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
    ['free', 'The Free plan keeps no history.'],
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
    expect(el.querySelectorAll('[data-v2-access]')).toHaveLength(0);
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

describe('what the screen leaves out', () => {
  it.each(['incident', 'unchanged', 'first', 'unchecked', 'free'] as const)(
    'on %s: no "Send to my developer", no "Check now" and no button but the site picker’s',
    (state) => {
      const el = preview(state);
      expect(text(el)).not.toMatch(/send to my developer/i);
      expect([...el.querySelectorAll('button')].map((b) => text(b))).toEqual(
        state === 'free' ? [] : ['Show'],
      );
    },
  );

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
