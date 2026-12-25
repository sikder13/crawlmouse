/**
 * The monitoring status (issue #525) as the site page and each dashboard draw it: a site with history
 * and one with none, each answer an alert can have, the pages counted, and "Not known" for what no
 * record holds.
 */
import { JSDOM } from 'jsdom';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { FixtureDataset } from '@crawlmouse/types/v2';
import {
  BAD_ACCOUNT_ID,
  dashboardPreview,
  freeBackDataset,
  freeBackViewer,
  noSiteDataset,
} from '../../app/(v2-preview)/v2-preview/_preview/accounts';
import heading from '../../components/v2/Heading.module.css';
import shared from '../../components/v2/screens/account/AccountScreen.module.css';
import { DashboardScreen } from '../../components/v2/screens/dashboard/DashboardScreen';
import { ProDashboardScreen } from '../../components/v2/screens/dashboard-pro/ProDashboardScreen';
import { FirstCheckScreen } from '../../components/v2/screens/site/FirstCheckScreen';
import { SiteScreen } from '../../components/v2/screens/site/SiteScreen';
import type { AlertChannel, AlertOutcome, LastAlerts } from '../../lib/v2/account/last-alerts';
import { ALL_SHOWN } from '../../lib/v2/features';
import { fixture } from '../../lib/v2/fixtures';
import { viewAt } from '../../lib/v2/view/account';
import { accountShellView } from '../../lib/v2/view/account-shell';
import { dashboardView } from '../../lib/v2/view/dashboard';
import { proDashboardView } from '../../lib/v2/view/dashboard-pro';
import { sitePage, type NextChecks } from '../../lib/v2/view/site';

const bad = fixture('bad-site');
const home = { accountId: BAD_ACCOUNT_ID, now: bad.as_of };
const OUTFITTER = '50000000-0000-4000-8000-000000000001';
const NAHLTECH = '50000000-0000-4000-8000-000000000002';
/** 11:37 UTC, 06:37 in the account's zone: a minute no stand-in from the schedule can produce. */
const NEXT: NextChecks = new Map([[OUTFITTER, '2026-11-13T11:37:00.000Z']]);

const alerts = (...channels: [AlertChannel, AlertOutcome][]): LastAlerts =>
  new Map([
    [
      OUTFITTER,
      {
        at: '2026-10-30T10:03:00.000Z',
        channels: channels.map(([channel, outcome]) => ({ channel, outcome })),
      },
    ],
  ]);

/** bad-site with nahltech.com added and never checked. */
function unchecked(): FixtureDataset {
  const d = structuredClone(bad);
  const gone = new Set(d.checks.filter((c) => c.site_id === NAHLTECH).map((c) => c.id));
  return {
    ...d,
    checks: d.checks.filter((c) => !gone.has(c.id)),
    changes: d.changes.filter((c) => !gone.has(c.check_id)),
    fixes: d.fixes.filter((f) => f.site_id !== NAHLTECH),
  };
}

type Readings = Record<string, string>;
/** The visible words of each reading: no column name repeated for a phone, no screen-reader word. */
function readings(root: Element): Readings {
  return Object.fromEntries(
    [...root.querySelectorAll('[data-v2-reading]')].map((el) => {
      const own = el.cloneNode(true) as Element;
      own
        .querySelectorAll('[aria-hidden="true"], [data-v2-sr-only], dt')
        .forEach((x) => x.remove());
      return [el.getAttribute('data-v2-reading')!, own.textContent!];
    }),
  );
}
const doc = (el: ReactElement) => new JSDOM(renderToStaticMarkup(el)).window.document;

function onSite(d: FixtureDataset, id: string, next?: NextChecks, last?: LastAlerts): Readings {
  const page = sitePage(d, home, id, next, { alerts: last });
  const page$ = doc(
    page.kind === 'site' ? (
      <SiteScreen
        data={page.site}
        shell={accountShellView(viewAt(d, home), 'Sites', { role: 'owner' })}
      />
    ) : (
      <FirstCheckScreen data={page.first} />
    ),
  );
  return readings(page$.querySelector('[data-v2-monitoring]')!);
}

const DASHBOARDS = {
  Pro: (d: FixtureDataset, next?: NextChecks, last?: LastAlerts) => (
    <ProDashboardScreen data={proDashboardView(d, home, next, 'owner', last)} />
  ),
  'paid, not Pro’s': (d: FixtureDataset, next?: NextChecks, last?: LastAlerts) => (
    <DashboardScreen data={dashboardView(d, home, next, [], ALL_SHOWN, last)} />
  ),
};
/** A dashboard's readings by host. */
function onDashboard(el: ReactElement): Record<string, Readings> {
  const rows = doc(el).querySelectorAll('[data-v2-monitoring] tbody tr');
  return Object.fromEntries(
    [...rows].map((r) => [r.querySelector('th')!.textContent!, readings(r)]),
  );
}

const EVERY = {
  'the site page': (d: FixtureDataset, id: string, next?: NextChecks, last?: LastAlerts) =>
    onSite(d, id, next, last),
  ...Object.fromEntries(
    Object.entries(DASHBOARDS).map(([name, el]) => [
      `the dashboard, ${name}`,
      (d: FixtureDataset, id: string, next?: NextChecks, last?: LastAlerts) =>
        onDashboard(el(d, next, last))[d.sites.find((s) => s.id === id)!.host]!,
    ]),
  ),
};

describe.each(Object.entries(EVERY))('%s', (_, at) => {
  it('a site with history: its last successful check, last attempt, next check and page count', () => {
    const r = at(bad, OUTFITTER, NEXT);
    expect(r.success).toBe('Fri 30 Oct 06:02 EDT');
    expect(r.attempt).toBe('Fri 30 Oct 06:02 EDTFinished');
    expect(r.next).toBe('Fri 13 Nov around 06:37 EST');
    // The latest check's own count, read from the record.
    const last = bad.checks.find((c) => c.finished_at?.startsWith('2026-10-30T10:02'))!;
    expect(last.site_id).toBe(OUTFITTER);
    expect(r.pages).toBe(`${last.coverage!.pages_crawled} pages`);
    expect(last.coverage!.pages_crawled).toBe(214);
  });

  it('a site with none: every reading is not known, with no time and no zero', () => {
    const r = at(unchecked(), NAHLTECH, new Map());
    expect(r).toEqual({
      success: 'Not known',
      attempt: 'Not known',
      next: 'Not known',
      alert: 'Not known',
      pages: 'Not known',
    });
  });

  it('a failed attempt after a good check: both times, and whose page count it is', () => {
    const d = structuredClone(bad);
    const last = d.checks.find((c) => c.finished_at?.startsWith('2026-10-30T10:02'))!;
    d.checks.push({
      ...last,
      id: 'c0000000-0000-4000-8000-0000000000fe',
      status: 'failed',
      // After the good check's finish at 10:02 and before the dataset's now, 10:05.
      queued_at: '2026-10-30T10:03:00Z',
      started_at: '2026-10-30T10:03:10Z',
      finished_at: '2026-10-30T10:04:00Z',
      coverage: null,
    });
    const r = at(d, OUTFITTER, NEXT);
    expect(r.success).toBe('Fri 30 Oct 06:02 EDT');
    expect(r.attempt).toBe('Fri 30 Oct 06:04 EDTFailed');
    expect(r.pages).toBe('214 pagesfrom the last successful check');
  });

  it('an alert sent: Slack’s arrived; an email’s arrival is not claimed', () => {
    expect(at(bad, OUTFITTER, NEXT, alerts(['slack', 'sent'])).alert).toBe(
      'Fri 30 Oct 06:03 EDTArrived in Slack',
    );
    expect(at(bad, OUTFITTER, NEXT, alerts(['email', 'sent'])).alert).toBe(
      'Fri 30 Oct 06:03 EDTEmail sentemail arrival not known',
    );
  });

  it('an alert that failed, and one still being retried, say so', () => {
    expect(at(bad, OUTFITTER, NEXT, alerts(['email', 'failed'], ['slack', 'failed'])).alert).toBe(
      'Fri 30 Oct 06:03 EDTEmail failedSlack failed',
    );
    expect(at(bad, OUTFITTER, NEXT, alerts(['email', 'retrying'])).alert).toBe(
      'Fri 30 Oct 06:03 EDTEmail retrying',
    );
  });

  it('no alert yet is told apart from one that could not be read', () => {
    expect(at(bad, OUTFITTER, NEXT, new Map([[OUTFITTER, null]])).alert).toBe('No alert yet');
    expect(at(bad, OUTFITTER, NEXT, new Map()).alert).toBe('Not known');
  });

  it('a site that is not scheduled says why, whatever its column holds', () => {
    const next = new Map([[OUTFITTER, '2026-11-13T11:37:00.000Z']]);
    const site = (patch: Partial<FixtureDataset['sites'][number]>) => {
      const d = structuredClone(bad);
      Object.assign(d.sites.find((s) => s.id === OUTFITTER)!, patch);
      return at(d, OUTFITTER, next).next;
    };
    expect(site({ paused: true })).toBe('Paused');
    expect(site({ schedule: null })).toBe('Not scheduled');
  });
});

describe('the dashboard', () => {
  it('lists every site', () => {
    for (const el of Object.values(DASHBOARDS)) {
      expect(Object.keys(onDashboard(el(bad))).sort()).toEqual(bad.sites.map((s) => s.host).sort());
    }
  });

  it('names each column twice: drawn, and for a screen reader where the header is not drawn', () => {
    // One of the two is announced at a time (DrawnName). Only the second may carry the screen-reader
    // mark: the layout checks pass over what is marked, and a drawn header must stay checked.
    for (const el of Object.values(DASHBOARDS)) {
      const head = doc(el(bad)).querySelector('[data-v2-monitoring] thead')!;
      expect(head.closest('[data-v2-sr-only]')).toBeNull();
      const names = [...head.querySelectorAll('th')].map((th) => {
        expect(th.hasAttribute('data-v2-sr-only')).toBe(false);
        const [drawn, read, ...rest] = [...th.children];
        expect(rest).toEqual([]);
        expect(drawn!.querySelector('[data-v2-sr-only]')).toBeNull();
        expect(read!.querySelector('[data-v2-sr-only]')!.textContent).toBe(drawn!.textContent);
        return drawn!.textContent;
      });
      expect(names).toEqual([
        'Site',
        'Last successful check',
        'Last attempt',
        'Next scheduled check',
        'Last alert',
        'Pages in last check',
      ]);
    }
  });

  it('lets a site name wrap after a dot or a hyphen, before it breaks inside a word', () => {
    for (const el of Object.values(DASHBOARDS)) {
      const hosts = [...doc(el(bad)).querySelectorAll('[data-v2-monitoring] tbody th > span')];
      const parts = hosts.map((h) => h.innerHTML.split('<wbr>'));
      expect(parts).toContainEqual(['redbirdaviation.', 'com']);
      expect(parts).toContainEqual(['staging.', 'example-', 'outfitter.', 'dev']);
    }
  });

  it('on Free lists every site too, a paused one as paused', () => {
    const d = freeBackDataset();
    const rows = onDashboard(<DashboardScreen data={dashboardView(d, freeBackViewer())} />);
    expect(Object.keys(rows)).toHaveLength(d.sites.length);
    expect(rows['nahltech.com']!.next).toBe('Paused');
  });

  it('sets card titles at one size, whatever order the stylesheets load in', () => {
    // `.h2` (15px) and Heading's `.s` (18px) tie, so a title with both takes the one loaded last.
    const titles = (el: ReactElement) =>
      [...doc(el).querySelectorAll('h2')].filter((h) => h.classList.contains(heading.s!));
    const free = dashboardView(freeBackDataset(), freeBackViewer());
    const at18 = {
      paid: DASHBOARDS['paid, not Pro’s'](bad),
      'paid, no site': DASHBOARDS['paid, not Pro’s'](noSiteDataset()),
      'paid, first run': <DashboardScreen data={dashboardPreview('day0')} />,
      Free: <DashboardScreen data={free} />,
    };
    for (const [name, el] of Object.entries(at18)) {
      const found = titles(el);
      expect(found.length, name).toBeGreaterThan(0);
      for (const h of found)
        expect(h.classList.contains(shared.h2!), `${name}: ${h.textContent}`).toBe(false);
    }
    // Pro's titles keep the 15px class, as on the site page.
    for (const h of titles(DASHBOARDS.Pro(bad))) expect(h.classList).toContain(shared.h2);
  });

  it('with no site has no monitoring card', () => {
    for (const el of Object.values(DASHBOARDS)) {
      expect(doc(el(noSiteDataset())).querySelector('[data-v2-monitoring]')).toBeNull();
    }
  });
});
