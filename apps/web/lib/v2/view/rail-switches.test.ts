/**
 * The menu entries that follow a sprint switch (issue #642): Changes reads Timeline with
 * V2_MONITORING_UI on for the reader; with V2_AGENCY_TODAY on for them, Today is a link to /agency
 * and Clients one to the matrix beside it. Each is tried off, on, and at `preview` for a listed
 * reader and for one who is not.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ACCOUNT_VIEWERS, DATASET } from '../../../app/(v2-preview)/v2-preview/_preview/accounts';
import { fixture } from '../fixtures';
import { viewAt } from './account';
import type { RailLabel } from './account-actions';
import { accountShellView, todayShell, viewerShell, type NavItemView } from './account-shell';
import { markedFor } from './error-shell';

const LAB = 'b0000000-0000-4000-8000-000000000001';
const CUSTOMER = 'b0000000-0000-4000-8000-000000000002';

type AccountPreview = keyof typeof ACCOUNT_VIEWERS;

afterEach(() => vi.unstubAllEnvs());

const nav = (
  name: AccountPreview,
  userId: string | null = CUSTOMER,
  current: RailLabel = 'Changes',
): NavItemView[] =>
  accountShellView(
    viewAt(fixture(DATASET[name]), { ...ACCOUNT_VIEWERS[name](), userId }),
    current,
    { role: 'owner' },
  ).nav;
/** The Changes or Timeline entry: its heading, label and whether it is marked. */
const changes = (items: NavItemView[]) => {
  const n = items.find((i) => i.href === '/changes' || i.href === '/timeline')!;
  return [n.group, n.label, n.current];
};
const today = (items: NavItemView[]) => items.find((n) => n.label === 'Today')!.href;
const clients = (items: NavItemView[]) => items.find((n) => n.label === 'Clients')!.href;
/** The labels of the entries marked. */
const marked = (items: NavItemView[]) => items.filter((n) => n.current).map((n) => n.label);
/** The frame of a page under Clients, with its menu marked as the Today board's page marks it. */
const boardNav = (userId: string | null = CUSTOMER) =>
  todayShell(
    accountShellView(
      viewAt(fixture(DATASET.withheld), { ...ACCOUNT_VIEWERS.withheld(), userId }),
      'Clients',
      { role: 'owner' },
    ),
  ).nav;

describe.each([
  ['Pro', 'home'],
  ['Agency', 'withheld'],
] as const)('the entry at /changes, on %s', (_plan, name) => {
  it('reads Changes under Monitoring, marked, while V2_MONITORING_UI is off', () => {
    expect(changes(nav(name))).toEqual(['Monitoring', 'Changes', true]);
    expect(nav(name).map((n) => n.label)).not.toContain('Timeline');
  });

  it('reads Timeline in the same slot, marked, with it on', () => {
    const slot = nav(name).findIndex((n) => n.label === 'Changes');
    vi.stubEnv('V2_MONITORING_UI', '1');
    const items = nav(name);
    expect(changes(items)).toEqual(['Monitoring', 'Timeline', true]);
    expect(items.findIndex((n) => n.label === 'Timeline')).toBe(slot);
    expect(items.map((n) => n.label)).not.toContain('Changes');
  });

  it('reads Timeline at preview for a listed reader only', () => {
    vi.stubEnv('V2_MONITORING_UI', 'preview');
    vi.stubEnv('V2_SPRINT_PREVIEW_USERS', LAB);
    expect(changes(nav(name, LAB))[1]).toBe('Timeline');
    expect(changes(nav(name, CUSTOMER))[1]).toBe('Changes');
    expect(changes(nav(name, null))[1]).toBe('Changes');
  });
});

describe('the "Pro" mark', () => {
  const SWITCHES = ['V2_MONITORING_UI', 'V2_MONITORING_ENGINE', 'V2_INCIDENT_ALERTS'];
  const tagged = (name: AccountPreview, userId?: string | null) =>
    nav(name, userId)
      .filter((n) => n.tag !== null)
      .map((n) => [n.label, n.tag]);
  const OFF = [
    ['Competitors', 'Pro'],
    ['Reports', 'Pro'],
  ];
  const ON = [['Timeline', 'Pro'], ['Alerts', 'Pro'], ...OFF];
  const same = (a: unknown[], b: unknown[]) => expect([...a].sort()).toEqual([...b].sort());

  it('is on Timeline and Alerts too on Free, with the switches on for the reader', () => {
    same(tagged('clean'), OFF);
    for (const name of SWITCHES) vi.stubEnv(name, '1');
    same(tagged('clean'), ON);
    for (const name of SWITCHES) vi.stubEnv(name, 'preview');
    vi.stubEnv('V2_SPRINT_PREVIEW_USERS', LAB);
    same(tagged('clean', LAB), ON);
    same(tagged('clean', CUSTOMER), OFF);
  });

  it('is not on Alerts while its page is not the account’s incidents', () => {
    vi.stubEnv('V2_MONITORING_UI', '1');
    same(tagged('clean'), [['Timeline', 'Pro'], ...OFF]);
  });

  it('is on no entry on Pro or Agency', () => {
    for (const name of SWITCHES) vi.stubEnv(name, '1');
    for (const name of ['home', 'withheld'] as const) expect(tagged(name)).toEqual([]);
  });
});

describe('Today, on Agency', () => {
  it('has no address, so it is marked coming, while V2_AGENCY_TODAY is off', () => {
    expect(today(nav('withheld'))).toBeNull();
    vi.stubEnv('V2_MONITORING_UI', '1');
    expect(today(nav('withheld'))).toBeNull();
    expect(clients(nav('withheld'))).toBe('/agency');
    expect(marked(nav('withheld', CUSTOMER, 'Clients'))).toEqual(['Clients']);
    expect(boardNav()).toEqual(nav('withheld', CUSTOMER, 'Clients'));
  });

  it('is a link to the agency’s home with it on, and at preview for a listed reader only', () => {
    vi.stubEnv('V2_AGENCY_TODAY', '1');
    expect(today(nav('withheld'))).toBe('/agency');
    expect(clients(nav('withheld'))).toBe('/agency?view=clients');
    vi.stubEnv('V2_AGENCY_TODAY', 'preview');
    vi.stubEnv('V2_SPRINT_PREVIEW_USERS', LAB);
    expect(today(nav('withheld', LAB))).toBe('/agency');
    expect(clients(nav('withheld', LAB))).toBe('/agency?view=clients');
    expect(today(nav('withheld', CUSTOMER))).toBeNull();
    expect(clients(nav('withheld', CUSTOMER))).toBe('/agency');
  });

  it('is the one entry marked on the board, and Clients the one on a page under it', () => {
    vi.stubEnv('V2_AGENCY_TODAY', '1');
    expect(marked(boardNav())).toEqual(['Today']);
    expect(marked(nav('withheld', CUSTOMER, 'Clients'))).toEqual(['Clients']);
  });

  it('no entry of either menu leads to /agency/today, which is no page, or shares an address', () => {
    for (const value of ['', '1']) {
      vi.stubEnv('V2_AGENCY_TODAY', value);
      for (const name of ['home', 'withheld'] as const) {
        const hrefs = nav(name).flatMap((n) => n.href ?? []);
        expect(hrefs).not.toContain('/agency/today');
        expect(new Set(hrefs).size).toBe(hrefs.length);
      }
    }
  });

  it('is never on the Pro menu', () => {
    vi.stubEnv('V2_AGENCY_TODAY', '1');
    expect(nav('home').map((n) => n.label)).not.toContain('Today');
  });
});

describe('the entries with a page today', () => {
  it('link it and carry no coming mark: Alerts on both menus, Competitors on Pro', () => {
    const href = (name: AccountPreview, label: string) =>
      nav(name).find((n) => n.label === label)?.href;
    expect(href('home', 'Alerts')).toBe('/alerts');
    expect(href('withheld', 'Alerts')).toBe('/alerts');
    expect(href('home', 'Competitors')).toBe('/competitors');
    expect(nav('home').filter((n) => n.href === null)).toEqual([]);
    expect(
      nav('withheld')
        .filter((n) => n.href === null)
        .map((n) => n.label),
    ).toEqual(['Today']);
  });
});

describe('the error page’s frame', () => {
  it.each([
    ['', '/agency', null, 'Clients', 'page'],
    ['', '/agency', 'clients', 'Clients', 'page'],
    ['1', '/agency', null, 'Today', 'page'],
    ['1', '/agency', 'clients', 'Clients', 'page'],
    ['1', '/agency/clients/x', null, 'Clients', 'location'],
    ['1', '/agency/reports', null, 'Reports', 'location'],
  ])(
    'with V2_AGENCY_TODAY at %j, %s with view %j marks %s as %s',
    (value, path, view, label, is) => {
      vi.stubEnv('V2_AGENCY_TODAY', value);
      const frame = viewerShell({
        userId: CUSTOMER,
        email: null,
        seat: { role: 'owner', theme: 'system' },
        account: { id: 'a', kind: 'agency', name: null, state: 'agency' },
        tier: 'agency',
        accounts: [],
      });
      const m = markedFor(frame, path, view);
      expect([marked(m.shell.nav), m.currentIs]).toEqual([[label], is]);
    },
  );

  it('follows the same switches for its reader', () => {
    vi.stubEnv('V2_MONITORING_UI', 'preview');
    vi.stubEnv('V2_SPRINT_PREVIEW_USERS', LAB);
    const frame = (userId: string) =>
      viewerShell({
        userId,
        email: null,
        seat: { role: 'owner', theme: 'system' },
        account: { id: 'a', kind: 'personal', name: null, state: 'pro' },
        tier: 'pro',
        accounts: [],
      });
    expect(changes(markedFor(frame(LAB), '/changes').shell.nav)[1]).toBe('Timeline');
    expect(changes(markedFor(frame(CUSTOMER), '/changes').shell.nav)[1]).toBe('Changes');
    // A failed /timeline marks the same entry, by the name the reader's switch gives it.
    expect(changes(markedFor(frame(LAB), '/timeline/watched-pages').shell.nav)[2]).toBe(true);
    expect(markedFor(frame(LAB), '/timeline').currentIs).toBe('page');
    expect(frame(LAB).nav.find((n) => n.label === 'Timeline')!.href).toBe('/timeline');
    expect(frame(CUSTOMER).nav.find((n) => n.label === 'Changes')!.href).toBe('/changes');
    expect(changes(markedFor(frame(LAB), '/timeline').shell.nav)).toEqual([
      'Monitoring',
      'Timeline',
      true,
    ]);
  });
});
