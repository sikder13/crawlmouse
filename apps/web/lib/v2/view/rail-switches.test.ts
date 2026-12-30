/**
 * The menu entries that follow a sprint switch (issue #642): Changes reads Timeline with
 * V2_MONITORING_UI on for the reader, and Today is a link with V2_AGENCY_TODAY on for them. Each is
 * tried off, on, and at `preview` for a listed reader and for one who is not.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ACCOUNT_VIEWERS, DATASET } from '../../../app/(v2-preview)/v2-preview/_preview/accounts';
import { fixture } from '../fixtures';
import { viewAt } from './account';
import type { RailLabel } from './account-actions';
import { accountShellView, viewerShell, type NavItemView } from './account-shell';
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
/** The entry at /changes: its heading, label and whether it is marked. */
const changes = (items: NavItemView[]) => {
  const n = items.find((i) => i.href === '/changes')!;
  return [n.group, n.label, n.current];
};
const today = (items: NavItemView[]) => items.find((n) => n.label === 'Today')!.href;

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

describe('Today, on Agency', () => {
  it('has no address, so it is marked coming, while V2_AGENCY_TODAY is off', () => {
    expect(today(nav('withheld'))).toBeNull();
    vi.stubEnv('V2_MONITORING_UI', '1');
    expect(today(nav('withheld'))).toBeNull();
  });

  it('is a link with it on, and at preview for a listed reader only', () => {
    vi.stubEnv('V2_AGENCY_TODAY', '1');
    expect(today(nav('withheld'))).toBe('/agency/today');
    vi.stubEnv('V2_AGENCY_TODAY', 'preview');
    vi.stubEnv('V2_SPRINT_PREVIEW_USERS', LAB);
    expect(today(nav('withheld', LAB))).toBe('/agency/today');
    expect(today(nav('withheld', CUSTOMER))).toBeNull();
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
    expect(changes(markedFor(frame(LAB), '/timeline').shell.nav)).toEqual([
      'Monitoring',
      'Timeline',
      true,
    ]);
  });
});
