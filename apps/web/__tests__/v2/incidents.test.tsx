/**
 * Alerts with the monitoring UI on (issue #646), rendered from the boards' fixture: the incidents
 * table, one incident's page, the rules and the sent log, word for word where the issue gives words.
 */
import { JSDOM } from 'jsdom';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AlertsTabs } from '../../components/v2/screens/alerts/AlertsTabs';
import { IncidentScreen } from '../../components/v2/screens/alerts/IncidentScreen';
import {
  alertsTabPreview,
  incidentPreview,
} from '../../app/(v2-preview)/v2-preview/_preview/screens';
import { BOARD_RECORDS, FREE_RECORDS } from '../../lib/v2/fixtures/monitoring-board';
import {
  alertsTabView,
  elapsed,
  incidentView,
  tabOf,
  type MonitoringRecords,
} from '../../lib/v2/view/incidents';

const page = (el: ReactElement) =>
  new JSDOM(`<body>${renderToStaticMarkup(el)}</body>`).window.document.querySelector('main')!;
/** The words of an element as they are heard: what is hidden from assistive technology is left out. */
const text = (el: Element | null) => {
  const c = el!.cloneNode(true) as Element;
  c.querySelectorAll('[aria-hidden="true"]').forEach((n) => n.remove());
  // A block's end separates words; textContent alone would join them.
  c.querySelectorAll('b, span, a, dt, div').forEach((n) => n.append(' '));
  return c
    .textContent!.replace(/\s+/g, ' ')
    .replace(/ ([.,:])/g, '$1')
    .trim();
};
const headers = (main: Element, table = 'table') =>
  [...main.querySelectorAll(`${table} thead th`)].map(text);
const rows = (main: Element) =>
  [...main.querySelectorAll('tbody tr')].map((r) => [...r.querySelectorAll('td, th')].map(text));
const primaries = (main: Element) => [...main.querySelectorAll('[data-v2-primary]')].map(text);
const shell = incidentPreview().shell;
const tab = (t: 'incidents' | 'rules' | 'sent', r: MonitoringRecords = BOARD_RECORDS) =>
  alertsTabView(r, shell, t);

describe('the incidents list', () => {
  const main = page(<AlertsTabs data={alertsTabPreview('incidents')} />);

  it('is a table with the six columns, one row per incident', () => {
    expect(headers(main)).toEqual([
      'Opened',
      'Level',
      'What happened',
      'State',
      'Who was told',
      'Lasted',
    ]);
    const heard = rows(main).map((r) =>
      r.map((c, i) => (i === 2 ? c.replace(/(Open the \w+):.*$/, '$1') : c)),
    );
    const happened = (s: string) => expect.stringContaining(s);
    expect(heard).toEqual([
      [
        'Sun 27 Dec, 21:40',
        happened('Urgent'),
        'example-outfitter.com ChatGPT search is blocked by robots.txt on 25 of 25 watched pages. Open the incident',
        happened('Nobody has answered'),
        'Maya, by Slack. Delivered 21:48.',
        '8 h 20 min',
      ],
      [
        'Thu 24 Dec, 06:00',
        happened('Worth knowing'),
        'example-outfitter.com /pricing gives Claude-SearchBot 134 words, down from 1,120. Open the incident',
        happened('Maya is on it since Thu 24 Dec, 09:12'),
        'Maya, in the weekly digest',
        '4 days',
      ],
      [
        'Tue 17 Nov, 14:02',
        happened('Urgent'),
        'example-outfitter.com PerplexityBot was blocked by a rule on 25 of 25 watched pages. Open the proof',
        happened('Proven Wed 18 Nov, 06:00'),
        'Maya, by Slack and email',
        '15 h 58 min',
      ],
      [
        'Mon 2 Nov, 06:00',
        happened('For the record'),
        'example-blog.com robots.txt changed. No crawler lost access. Open the change',
        happened('Closed'),
        'Nobody. Timeline only.',
        'none',
      ],
    ]);
  });

  it('shows the three levels and Recovered, each status with a shape or, where neutral, its words', () => {
    const pills = [...main.querySelectorAll('tbody [data-v2-pill]')].map(
      (p) => `${p.getAttribute('data-v2-pill')} ${text(p)}`,
    );
    const has = (s: RegExp) =>
      expect(
        pills.some((p) => s.test(p)),
        String(s),
      ).toBe(true);
    has(/^bad .*Urgent/);
    has(/^warn .*Worth knowing/);
    has(/^neutral For the record/);
    has(/^ok .*Recovered/);
    has(/^warn .*Open/);
  });

  it('says what is open and unanswered, in the board’s words', () => {
    expect(text(main.querySelector('h1'))).toBe(
      '2 incidents are open. The urgent one has had no answer for 8 hours.',
    );
    const all = text(main);
    for (const s of [
      'ChatGPT search has been blocked on example-outfitter.com since Sun 27 Dec, 21:40. Maya was told by Slack at 21:48 and has not answered.',
      '5 sites watched · alerts by Slack and email · urgent alerts are sent at once, day or night',
      'An incident groups every change with the same cause, so one problem is one line here and one message to you. Showing 4 of 4 in the last 90 days.',
    ])
      expect(all).toContain(s);
  });

  it('has one orange element, "I’m on it" beside it, and "Send a test alert"', () => {
    expect(primaries(main)).toEqual(['Open the urgent incident']);
    const buttons = [...main.querySelectorAll('button')].map(text);
    expect(buttons).toContain('I’m on it');
    expect(renderToStaticMarkup(<AlertsTabs data={alertsTabPreview('incidents')} />)).toContain(
      'Send a test alert',
    );
  });

  it('has the three tabs, the open one marked', () => {
    const live = page(<AlertsTabs data={tab('rules')} />);
    const links = [...live.querySelectorAll('nav a')]
      .map((a) => [text(a), a.getAttribute('href'), a.getAttribute('aria-current')])
      .filter(([, href]) => href!.startsWith('/alerts'));
    expect(links).toEqual([
      ['Incidents', '/alerts', null],
      ['Rules', '/alerts?tab=rules', 'page'],
      ['Sent log', '/alerts?tab=sent', null],
    ]);
  });

  it('a Free account with nothing found says so, with no orange element and no Slack', () => {
    const free = page(<AlertsTabs data={alertsTabPreview('incidents', 'clean')} />);
    expect(text(free.querySelector('h1'))).toBe('No incident is open.');
    expect(text(free)).toContain('No incident in the last 90 days.');
    expect(text(free)).toContain('1 site watched · alerts by email');
    expect(free.querySelector('table')).toBeNull();
    expect(primaries(free)).toEqual([]);
    expect(text(free)).not.toContain('Slack');
  });
});

describe('one incident', () => {
  const main = page(<IncidentScreen data={incidentPreview()} />);

  it('leads with how long, who was told, and the three buttons', () => {
    expect(text(main.querySelector('h1'))).toBe(
      'ChatGPT search has been blocked on example-outfitter.com for 8 hours 20 minutes.',
    );
    expect(text(main)).toContain(
      'It started Sun 27 Dec, 21:40. Maya was told by Slack and email at 21:48. Nobody has answered yet.',
    );
    expect(text(main)).toContain('Urgent · opened Sun 27 Dec, 21:47 · 25 of 25 watched pages');
    expect(primaries(main)).toEqual(['Open the fix']);
    expect([...main.querySelectorAll('button')].map(text)).toEqual([
      'I’m on it',
      'This is intended',
    ]);
    // "Open the fix" goes to a part on this page.
    const href = main.querySelector('[data-v2-primary]')!.getAttribute('href')!;
    expect(text(main.querySelector(href))).toContain('One next step');
  });

  it('shows the five parts in order, then how it was seen', () => {
    expect(
      [...main.querySelectorAll('[data-v2-part]')].map((p) => [
        text(p.querySelector('dt')),
        text(p.querySelector('dd')),
      ]),
    ).toEqual([
      ['What changed', 'robots.txt gained three lines at about 21:14 on Sun 27 Dec.'],
      ['Where', 'All 25 watched pages of example-outfitter.com.'],
      [
        'Likely cause',
        'An edit to robots.txt. The three lines name OAI-SearchBot and ChatGPT-User.',
      ],
      [
        'One next step',
        'Remove the three lines, or mark this as intended if you meant to block them.',
      ],
      [
        'What we tested',
        'robots.txt and 25 pages, as 6 AI crawlers. Our test carries each crawler’s name. The real crawlers’ own visits were not measured.',
      ],
      ['How it was seen', 'Declared: your robots.txt says so'],
    ]);
  });

  it('shows robots.txt before and after, the added lines marked', () => {
    const [before, after] = [...main.querySelectorAll('figure')];
    expect(text(before!.querySelector('figcaption'))).toBe('Before, Sun 27 Dec, 20:40');
    expect(before!.querySelector('pre')!.textContent!.trim()).toBe('User-agent: *\nAllow: /');
    expect(text(after!.querySelector('figcaption'))).toBe('After, Sun 27 Dec, 21:40');
    const pre = after!.querySelector('pre')!.cloneNode(true) as Element;
    pre.querySelectorAll('[data-v2-sr-only]').forEach((n) => n.remove());
    expect(pre.textContent!.split('\n').filter(Boolean)).toEqual([
      'User-agent: *',
      'Allow: /',
      '+ User-agent: OAI-SearchBot',
      '+ User-agent: ChatGPT-User',
      '+ Disallow: /',
    ]);
  });

  it('shows who was told and when, "Waiting to confirm" and "Still open" included', () => {
    expect(headers(main)).toEqual(['When', 'What happened', 'To whom', 'Result']);
    const got = rows(main);
    expect(got.map((r) => r.slice(0, 3))).toEqual([
      ['21:40', 'The hourly read found the change.', 'Nobody yet'],
      ['21:47', 'A second read confirmed it. Opened as urgent.', 'Nobody yet'],
      ['21:48', 'Urgent alert sent.', 'Maya, by Slack'],
      ['21:48', 'Urgent alert sent.', 'Maya, by email'],
      ['Mon 28 Dec, 06:00', 'The daily watch found it still blocked. No second alert.', 'Nobody'],
    ]);
    const results = ['Waiting to confirm', 'Opened', 'Delivered', 'Delivered', 'Still open'];
    results.forEach((s, i) => expect(got[i]![3]).toContain(s));
  });

  it('an incident with no parts recorded says so; an unknown id is none', () => {
    const other = page(
      <IncidentScreen data={incidentView(BOARD_RECORDS, shell, 'perplexitybot-rule')!} />,
    );
    expect(text(other)).toContain('The parts of this incident are not recorded yet.');
    expect(text(other)).toContain('Recovered. Proven Wed 18 Nov, 06:00.');
    expect(primaries(other)).toEqual([]);
    expect(incidentView(BOARD_RECORDS, shell, 'nope')).toBeNull();
  });
});

describe('the rules', () => {
  const main = page(<AlertsTabs data={alertsTabPreview('rules')} />);

  it('shows four rows, each with its trigger, how it is sent and who', () => {
    expect(headers(main)).toEqual(['Level', 'What triggers it', 'How it is sent', 'Who']);
    const got = rows(main);
    expect(got).toHaveLength(4);
    ['Urgent', 'Worth knowing', 'For the record', 'Recovered'].forEach((l, i) =>
      expect(got[i]![0]).toContain(l),
    );
    for (const r of got) for (const c of r) expect(c).not.toBe('');
  });

  it('marks the webhook, the second contact and the all-quiet note as coming, with no control', () => {
    const items = [...main.querySelectorAll('li')].filter((l) => /Coming soon/.test(text(l)));
    expect(items).toHaveLength(3);
    expect(items.map(text).join(' ')).toMatch(/webhook.*second contact.*all is quiet/i);
    for (const i of items) expect(i.querySelector('a, button, input')).toBeNull();
  });

  it('names the bounce and asks for the address to be checked', () => {
    expect(text(main.querySelector('h1'))).toBe(
      'Urgent alerts reach Maya at once, by Slack and email.',
    );
    expect(text(main)).toContain(
      'Three levels decide what interrupts you. One email bounced on Tue 17 Nov, so check the address below.',
    );
    expect(primaries(main)).toEqual(['Check the email address']);
  });
});

describe('the sent log', () => {
  const main = page(<AlertsTabs data={alertsTabPreview('sent')} />);

  it('lists delivered, bounced, digest and test rows, a bounce as failed', () => {
    expect(headers(main)).toEqual(['Sent', 'Message', 'To', 'By', 'Result']);
    const got = rows(main);
    expect(got).toHaveLength(BOARD_RECORDS.sent.length);
    expect(got.some((r) => /^Weekly digest/.test(r[1]!) && /Delivered/.test(r[4]!))).toBe(true);
    expect(got.some((r) => /^Test alert/.test(r[1]!) && /Delivered/.test(r[4]!))).toBe(true);
    const bounced = got.filter((r) => /Bounced/.test(r[4]!));
    expect(bounced).toHaveLength(1);
    expect(bounced[0]![4]).toContain('Failed');
    expect(text(main)).toContain(
      'Every message is listed with its result, so a missed alert is visible. Kept 90 days on Pro.',
    );
  });

  it('drops a message older than 90 days, and says when none was sent', () => {
    const old = { ...BOARD_RECORDS.sent[0]!, id: 'old', at: '2026-09-28T06:00:00.000Z' };
    const kept = tab('sent', { ...BOARD_RECORDS, sent: [...BOARD_RECORDS.sent, old] });
    expect(kept.tab === 'sent' && kept.rows.map((r) => r.key)).not.toContain('old');
    const none = page(<AlertsTabs data={tab('sent', FREE_RECORDS)} />);
    expect(text(none.querySelector('h1'))).toBe('No message has been sent yet.');
    expect(none.querySelector('table')).toBeNull();
  });
});

describe('the working-out', () => {
  it('writes an elapsed time in hours and minutes, and in days from 24 hours', () => {
    const min = 60_000;
    expect(elapsed(0)).toBe('0 min');
    expect(elapsed(60 * min)).toBe('1 h');
    expect(elapsed(61 * min, 'long')).toBe('1 hour 1 minute');
    expect(elapsed(24 * 60 * min - 1)).toBe('23 h 59 min');
    expect(elapsed(24 * 60 * min)).toBe('1 day');
  });

  it('counts the open incidents and the unanswered ones from the records', () => {
    const [urgent, worth, ...rest] = BOARD_RECORDS.incidents;
    const taken = {
      ...urgent!,
      state: { kind: 'open' as const, takenBy: { name: 'Maya', at: BOARD_RECORDS.now } },
    };
    const v = tab('incidents', { ...BOARD_RECORDS, incidents: [taken, worth!, ...rest] });
    expect(v.head.title).toBe('2 incidents are open.');
    expect(v.head.primary?.label).toBe('Open the newest incident');
    expect(v.tab === 'incidents' && v.take).toBeNull();
    const one = tab('incidents', { ...BOARD_RECORDS, incidents: [worth!] });
    expect(one.head.title).toBe('1 incident is open.');
  });

  it('reads an unknown or repeated ?tab= as the incidents', () => {
    expect([undefined, 'x', ['rules', 'sent'], 'rules', 'sent'].map(tabOf)).toEqual([
      'incidents',
      'incidents',
      'incidents',
      'rules',
      'sent',
    ]);
  });
});
