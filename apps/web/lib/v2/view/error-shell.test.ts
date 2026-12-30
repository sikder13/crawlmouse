/** The frame around a failed page: which entry it marks, and the menu before the reader is read. */
import { describe, expect, it } from 'vitest';
import { shellPreview } from '../../../app/(v2-preview)/v2-preview/_preview/accounts';
import { markedFor, menuOnlyShell } from './error-shell';

const marked = (path: string, shell = menuOnlyShell(path)) => {
  const m = markedFor(shell, path);
  return [m.shell.nav.filter((n) => n.current).map((n) => n.label), m.currentIs];
};

describe('markedFor', () => {
  it.each([
    ['/dashboard', ['Sites'], 'page'],
    ['/sites/0b0e7a52', ['Sites'], 'location'],
    ['/changes', ['Changes'], 'page'],
    ['/timeline', ['Changes'], 'location'],
    ['/competitors', ['Competitors'], 'page'],
    ['/agency/today', ['Today'], 'location'],
    ['/alerts', ['Alerts'], 'page'],
    ['/reports', ['Reports'], 'page'],
    ['/settings', ['Settings'], 'page'],
    ['/settings/profile', ['Settings'], 'location'],
    ['/agency', ['Clients'], 'page'],
    ['/agency/clients/x', ['Clients'], 'location'],
    ['/agency/reports', ['Reports'], 'location'],
    // Not under an entry because it begins like one.
    ['/changeset', [], 'location'],
  ])('%s marks %j as %s', (path, labels, currentIs) => {
    expect(marked(path)).toEqual([labels, currentIs]);
  });

  it('marks the longest address that holds the page, in the reader’s own frame', () => {
    const own = shellPreview('home');
    expect(marked('/settings/integrations', own)).toEqual([['Integrations'], 'page']);
    expect(marked('/settings/plan', own)).toEqual([['Plan & billing'], 'page']);
  });

  it('marks a site page under Clients on the agency rail', () => {
    expect(marked('/sites/x', shellPreview('withheld'))).toEqual([['Clients'], 'location']);
  });
});

describe('menuOnlyShell', () => {
  it('holds the menu without the entries some seats are not shown, and names no account', () => {
    const s = menuOnlyShell('/sites/x');
    expect(s.nav.map((n) => n.label)).toEqual([
      'Sites',
      'Changes',
      'Alerts',
      'Competitors',
      'Reports',
      'Seats',
      'Settings',
    ]);
    expect(s.nav.filter((n) => n.count || n.tag)).toEqual([]);
    expect([s.switcher, s.trial, s.plan, s.badge, s.me.email]).toEqual([
      null,
      null,
      null,
      null,
      null,
    ]);
  });

  it('is the agency menu under /agency', () => {
    expect(menuOnlyShell('/agency/reports').nav[0]!.label).toBe('Clients');
  });
});
