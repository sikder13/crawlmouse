/**
 * The pieces the monitoring screens share (issue #642): the status pill and line, the evidence
 * labels, the timeline table and the before-and-after card.
 */
import { JSDOM } from 'jsdom';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { BeforeAfterCard } from '../../components/v2/shared/BeforeAfterCard';
import { EvidenceLabel } from '../../components/v2/shared/EvidenceLabel';
import { StatusLine, StatusPill, type Level } from '../../components/v2/shared/StatusPill';
import { TimelineTable, type TimelineDay } from '../../components/v2/shared/TimelineTable';
import { action } from '../../lib/v2/view/account-actions';
import { statusLine, type WatchState } from '../../lib/v2/view/status-line';

const draw = (el: ReactElement) =>
  new JSDOM(renderToStaticMarkup(el)).window.document.body.firstElementChild as HTMLElement;

describe('StatusPill', () => {
  it.each([
    ['urgent', 'Urgent', 'square'],
    ['worth_knowing', 'Worth knowing', 'diamond'],
    ['for_the_record', 'For the record', 'dot'],
    ['recovered', 'Recovered', 'square'],
  ] as const)('%s says %s beside a %s', (level, name, shape) => {
    const pill = draw(<StatusPill level={level} />);
    expect(pill.textContent).toBe(name);
    const svg = pill.querySelector('svg')!;
    expect(svg.getAttribute('data-v2-shape')).toBe(shape);
    expect(svg.getAttribute('aria-hidden')).toBe('true');
  });

  it('gives no two levels the same colour and shape', () => {
    const levels: Level[] = ['urgent', 'worth_knowing', 'for_the_record', 'recovered'];
    const looks = levels.map((level) => {
      const pill = draw(<StatusPill level={level} />);
      return `${pill.className} ${pill.querySelector('svg')!.getAttribute('data-v2-shape')}`;
    });
    expect(new Set(looks).size).toBe(levels.length);
  });

  it('says a row’s own word in place of the level’s name', () => {
    expect(draw(<StatusPill level="urgent" label="Blocked" />).textContent).toBe('Blocked');
  });
});

describe('EvidenceLabel', () => {
  it.each([
    ['declared', 'Declared', /robots\.txt/],
    ['simulated', 'Simulated', /^We sent a request/],
    ['observed', 'Observed', /nothing shows this yet/],
  ] as const)('%s is its word, and its meaning only where asked', (kind, name, meaning) => {
    expect(draw(<EvidenceLabel kind={kind} />).textContent).toBe(name);
    const [label, says] = draw(<EvidenceLabel kind={kind} explain />).children;
    expect(label!.textContent).toBe(name);
    expect(says!.textContent).toMatch(meaning);
  });
});

describe('statusLine', () => {
  const at = { now: '2026-12-28T15:00:00Z', zone: 'America/New_York', href: '/changes' };
  const line = (w: WatchState) => statusLine(w, at);

  it('says what stands when nothing changed, with a link to the timeline', () => {
    const v = line({
      state: 'unchanged',
      watchedAt: '2026-12-28T11:04:00Z',
      reached: 12,
      crawlers: 14,
      unchangedDays: 1,
    });
    expect(v.sentence).toBe(
      'Watched today 06:04. 12 of 14 AI crawlers get your pages. Nothing has changed for 1 day.',
    );
    const el = draw(<StatusLine data={v} />);
    expect(el.querySelector('a')!.textContent).toBe('Open the timeline');
    expect(el.querySelector('[data-v2-primary]')).toBeNull();
  });

  it('names who is blocked, by what and on how many pages when an incident is open', () => {
    const blocked: Extract<WatchState, { state: 'urgent' }> = {
      state: 'urgent',
      since: '2026-12-27T11:04:00Z',
      blocked: ['GPTBot', 'ClaudeBot'],
      by: 'robots.txt',
      pages: 20,
      watchedPages: 20,
      openIncidents: 1,
    };
    expect(line(blocked).sentence).toBe(
      'Since 06:04 yesterday, GPTBot and ClaudeBot are blocked by robots.txt on all 20 watched pages. 1 incident open.',
    );
    // "all" is said only when it is so.
    expect(line({ ...blocked, blocked: ['GPTBot'], pages: 3, openIncidents: 2 }).sentence).toBe(
      'Since 06:04 yesterday, GPTBot is blocked by robots.txt on 3 of 20 watched pages. 2 incidents open.',
    );
    expect(draw(<StatusLine data={line(blocked)} />).querySelector('a')!.textContent).toBe(
      'Open the incident',
    );
  });

  it('says a watch that did not run did not run, and when the next is', () => {
    const v = line({
      state: 'unchecked',
      dueAt: '2026-12-28T11:00:00Z',
      nextAt: '2026-12-29T11:00:00Z',
    });
    expect(v.sentence).toBe(
      'Not checked today. Our crawler could not run at 06:00. The next look is on Tue 29 Dec at 06:00.',
    );
  });
});

describe('TimelineTable', () => {
  const day = (over: Partial<TimelineDay> = {}): TimelineDay => ({
    day: 'Sun 27 Dec',
    level: 'urgent',
    changed: 'GPTBot blocked',
    seen: ['declared', 'simulated'],
    told: 'you@company.com',
    ...over,
  });

  it('heads its five columns and reads each day as a row', () => {
    const el = draw(
      <TimelineTable days={[day(), day({ day: 'Sat 26 Dec', level: 'recovered' })]} />,
    );
    expect([...el.querySelectorAll('thead th')].map((th) => th.textContent)).toEqual([
      'Day',
      'Result',
      'What changed',
      'How it was seen',
      'Who was told',
    ]);
    expect([...el.querySelectorAll('tbody th')].map((th) => th.textContent)).toEqual([
      'Sun 27 Dec',
      'Sat 26 Dec',
    ]);
    expect(el.querySelectorAll('tbody tr:first-child [data-v2-evidence]')).toHaveLength(2);
  });

  it('names a column inside its cell for the eye only, the header being read already', () => {
    const cells = [...draw(<TimelineTable days={[day()]} />).querySelectorAll('tbody td')];
    expect(cells.map((c) => c.querySelector('[aria-hidden="true"]:not(svg)')?.textContent)).toEqual(
      [undefined, 'What changed', 'How it was seen', 'Who was told'],
    );
  });

  it('says what found a change before its evidence, where a row says it', () => {
    const cell = (over: Partial<TimelineDay>) =>
      draw(<TimelineTable days={[day(over)]} />).querySelector('tbody td:nth-of-type(3)')!
        .textContent;
    expect(cell({})).toBe('How it was seenDeclaredSimulated');
    expect(cell({ seenBy: ['Daily watch', 'You pressed Check now'] })).toBe(
      'How it was seenDaily watch, You pressed Check nowDeclaredSimulated',
    );
    // Nothing looked: the cell is empty, with no column name left standing on a phone.
    expect(cell({ seen: [], seenBy: [] })).toBe('');
  });

  it('refuses two rows for one day', () => {
    expect(() => draw(<TimelineTable days={[day(), day()]} />)).toThrow('more than one row');
  });
});

describe('BeforeAfterCard', () => {
  const card = (actions?: Parameters<typeof BeforeAfterCard>[0]['actions']) =>
    draw(
      <BeforeAfterCard
        level="urgent"
        title="GPTBot is blocked"
        meta="example.com, 20 pages"
        before={{ day: 'Sat 26 Dec', body: 'Allow: /' }}
        after={{ day: 'Sun 27 Dec', body: 'Disallow: /' }}
        cause="A new robots.txt"
        next="Remove the line"
        tested="We read robots.txt"
        actions={actions}
      />,
    );

  it('shows both days side by side, then the cause, the next step and what was tested', () => {
    const el = card();
    expect([...el.querySelectorAll('section')].map((s) => s.getAttribute('aria-label'))).toEqual([
      'Before, Sat 26 Dec',
      'After, Sun 27 Dec',
    ]);
    expect([...el.querySelectorAll('dt')].map((t) => t.textContent)).toEqual([
      'Likely cause',
      'Next step',
      'What we tested',
    ]);
  });

  it('leaves out each fact and day the record does not say', () => {
    const facts = (over: Partial<Parameters<typeof BeforeAfterCard>[0]>) =>
      draw(
        <BeforeAfterCard
          level="urgent"
          title="t"
          meta="m"
          before={{ body: 'a' }}
          after={{ day: 'Sun 27 Dec', body: 'b' }}
          {...over}
        />,
      );
    expect(facts({}).querySelector('dl')).toBeNull();
    expect(facts({}).querySelector('section')!.getAttribute('aria-label')).toBe('Before');
    expect([...facts({ next: 'n' }).querySelectorAll('dl > *')].map((x) => x.textContent)).toEqual([
      'Next step',
      'n',
    ]);
  });

  it('has no button where nothing would act on it, and its two answers where something does', () => {
    expect(card().querySelectorAll('button, a')).toHaveLength(0);
    // Any posting action stands in: the answers' own route comes with the screen that uses them.
    const post = action('theme', 'any');
    const names = [...card({ onIt: post, intended: post }).querySelectorAll('button')].map(
      (b) => b.textContent,
    );
    expect(names).toEqual(["I'm on it", 'This is intended']);
  });
});
