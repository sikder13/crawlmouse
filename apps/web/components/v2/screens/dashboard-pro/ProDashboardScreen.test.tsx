/**
 * The Pro dashboard as rendered: its four sections, and (CTO note 128) that every link and form on
 * it goes somewhere that answers. A link is checked against the app's own route files, so a target
 * that names no page fails here rather than on production.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { JSDOM } from 'jsdom';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { fixture } from '../../../../lib/v2/fixtures';
import { proDashboardView } from '../../../../lib/v2/view/dashboard-pro';
import { ProDashboardScreen } from './ProDashboardScreen';

const APP = resolve(__dirname, '../../../../app');
const BAD_ACCOUNT = 'a0000000-0000-4000-8000-000000000001';
const bad = fixture('bad-site');

type Data = Parameters<typeof proDashboardView>[0];

function doc(d: Data = bad, accountId = BAD_ACCOUNT, now = d.as_of) {
  const data = proDashboardView(d, { accountId, now });
  return new JSDOM(renderToStaticMarkup(<ProDashboardScreen data={data} />)).window.document;
}

/** challenged-site.json with account …c9 on Pro throughout, as the view tests use it. */
const CHALLENGED_ACCOUNT = 'a0000000-0000-4000-8000-0000000000c9';
function challengedOnPro(readInFull = false): Data {
  const d = structuredClone(fixture('challenged-site'));
  const acct = d.accounts.find((a) => a.id === CHALLENGED_ACCOUNT)!;
  acct.state = 'pro';
  acct.state_history = [{ state: 'pro', since: '2026-06-02T15:00:00Z' }];
  if (readInFull) {
    const c = d.checks.find((x) => x.id.endsWith('0ca'))!;
    c.coverage!.pages_crawled = c.coverage!.pages_discovered;
  }
  return d;
}

/** bad-site with an invitation to dev@ sent 30 Oct 13:00Z, not yet accepted. */
function invited(): Data {
  const d = structuredClone(bad);
  d.seats.push({
    ...structuredClone(d.seats[0]!),
    id: 'e0000000-0000-4000-8000-0000000000e2',
    email: 'dev@example-outfitter.com',
    name: null,
    role: 'developer',
    invited_at: '2026-10-30T13:00:00Z',
    accepted_at: null,
  });
  const latest = new Set(['06', '0c', '16', '20']);
  d.changes = d.changes.filter((c) => !latest.has(c.check_id.slice(-2)));
  return d;
}

/** bad-site in its first minutes, its first check running. */
function firstMinutes(): Data {
  const d = structuredClone(bad);
  d.accounts[0]!.state_history[0]!.since = '2026-10-25T02:30:00Z';
  d.seats[0]!.accepted_at = '2026-10-25T02:30:00Z';
  return d;
}

function pastDue(): Data {
  const d = structuredClone(bad);
  d.accounts[0]!.state = 'past_due';
  d.accounts[0]!.state_history.push({ state: 'past_due', since: '2026-10-30T09:00:00Z' });
  return d;
}

/**
 * The route file a path is served by: each segment a folder of that name, else the one dynamic
 * `[param]` folder beside it, through any `(group)` folder; a page or a route handler at the end.
 */
function served(path: string): boolean {
  const walk = (dir: string, parts: readonly string[]): boolean => {
    if (!existsSync(dir)) return false;
    const entries = readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory());
    const groups = entries.filter((e) => /^\(.+\)$/.test(e.name));
    if (parts.length === 0)
      return (
        ['page.tsx', 'route.ts'].some((f) => existsSync(join(dir, f))) ||
        groups.some((g) => walk(join(dir, g.name), parts))
      );
    const [head, ...rest] = parts;
    const exact = entries.find((e) => e.name === head);
    const dynamic = entries.find((e) => /^\[[^.\]]+\]$/.test(e.name));
    return (
      (exact !== undefined && walk(join(dir, exact.name), rest)) ||
      (dynamic !== undefined && walk(join(dir, dynamic.name), rest)) ||
      groups.some((g) => walk(join(dir, g.name), parts))
    );
  };
  return walk(APP, path.split('?')[0]!.split('/').filter(Boolean));
}

describe('ProDashboardScreen', () => {
  it('draws the headline, the sites, the changes and plan use in the design’s order', () => {
    const d = doc();
    expect(d.querySelector('h1')?.textContent).toBe(
      'Claude-SearchBot is now blocked on example-outfitter.com.',
    );
    expect(d.querySelector('[data-v2-situation]')?.getAttribute('data-v2-situation')).toBe(
      'change',
    );
    const heads = [...d.querySelectorAll('h2')].map((h) => h.textContent);
    expect(heads).toEqual([
      'Thu 29 Oct → Fri 30 Oct',
      'Sites',
      'Monitoring',
      'Changes this week',
      'Add a site',
    ]);
    // As drawn: Monitoring's header holds each name a second time, for a screen reader.
    d.querySelectorAll('thead [data-v2-sr-only]').forEach((e) => e.remove());
    expect([...d.querySelectorAll('table th[scope="col"]')].map((t) => t.textContent)).toEqual([
      'Site',
      'Technical SEO',
      'AI readability',
      'This week',
      'Next check',
      'Actions',
      // The Monitoring table, S-525.
      'Site',
      'Last successful check',
      'Last attempt',
      'Next scheduled check',
      'Last alert',
      'Pages in last check',
    ]);
    expect(d.querySelector('[aria-label="Plan use"]')?.textContent).toContain('Full renders');
  });

  it('draws the This week cells as pills in their tones', () => {
    // The first table is Sites; the Monitoring table below it has pills of its own.
    const pills = [...doc().querySelector('table')!.querySelectorAll('[data-v2-pill]')];
    expect(pills.map((p) => [p.getAttribute('data-v2-pill'), p.textContent])).toEqual([
      ['bad', 'Problem: Claude-SearchBot blocked'],
      ['ok', 'OK: Fix 01 proven'],
      ['neutral', 'No change'],
      ['neutral', 'No change'],
      ['neutral', 'No change'],
    ]);
  });

  for (const [situation, data, accountId, now] of [
    ['change', bad, BAD_ACCOUNT, bad.as_of],
    ['payfail', pastDue(), BAD_ACCOUNT, bad.as_of],
    ['seat', invited(), BAD_ACCOUNT, '2026-10-30T13:30:00Z'],
    ['running', firstMinutes(), BAD_ACCOUNT, '2026-10-25T02:33:00Z'],
    ['partial', challengedOnPro(), CHALLENGED_ACCOUNT, '2026-10-28T19:20:00Z'],
    ['aiwithheld', challengedOnPro(true), CHALLENGED_ACCOUNT, '2026-10-28T19:20:00Z'],
    ['deferred', challengedOnPro(), CHALLENGED_ACCOUNT, '2026-10-30T18:00:00Z'],
  ] as const) {
    it(`sends every link and form somewhere that answers: ${situation}`, () => {
      const d = doc(data, accountId, now);
      expect(d.querySelector('[data-v2-situation]')?.getAttribute('data-v2-situation')).toBe(
        situation,
      );
      // Rule 3: one accent on the page, hidden parts included (the visual harness counts those).
      expect(d.querySelectorAll('[data-v2-primary]').length).toBeLessThanOrEqual(1);
      const hrefs = [...d.querySelectorAll('a[href]')].map((a) => a.getAttribute('href')!);
      expect(hrefs.length).toBeGreaterThan(0);
      for (const h of hrefs) {
        expect(h, 'a link that goes nowhere').not.toMatch(/^#?$/);
        // An in-page anchor (the shell's skip link) answers when its target is on the page.
        if (h.startsWith('#')) {
          expect(d.getElementById(h.slice(1)), `${h} has no target`).not.toBeNull();
          continue;
        }
        expect(h.startsWith('/'), `${h} leaves the app`).toBe(true);
        expect(served(h), `${h} names no page`).toBe(true);
      }
      for (const f of d.querySelectorAll('form')) {
        expect(f.getAttribute('method')).toBe('post');
        expect(
          served(f.getAttribute('action')!),
          `${f.getAttribute('action')} names no route`,
        ).toBe(true);
      }
    });
  }

  it('posts "Manage billing" to the billing portal', () => {
    const form = [...doc(pastDue()).querySelectorAll('form')].find(
      (f) => f.textContent === 'Manage billing',
    );
    expect(form?.getAttribute('action')).toBe('/api/billing/portal');
  });
});

describe('the add-site card', () => {
  it('posts the address to /api/sites, under the id the #add-site links open', () => {
    const card = doc().getElementById('add-site');
    const form = card?.querySelector('form');
    expect(form?.getAttribute('action')).toBe('/api/sites');
    expect(form?.querySelector('input[name="url"]')?.hasAttribute('required')).toBe(true);
  });

  it('add-site card is visible without #add-site', () => {
    const d = doc();
    expect(d.getElementById('add-site')?.querySelector('input[name="url"]')).not.toBeNull();
    const link = d.querySelector('a[href="#add-site"]');
    expect(link?.textContent).toBe('Add a site');
    // The stylesheet is not applied here, so the rule that hid the card is looked for in its text.
    const css = readFileSync(join(__dirname, 'ProDashboardScreen.module.css'), 'utf8');
    const rules = css.match(/\.addSite[^{]*\{[^}]*\}/g) ?? [];
    expect(rules.length).toBeGreaterThan(0);
    for (const r of rules) expect(r).not.toMatch(/display:\s*none|visibility:\s*hidden/);
  });

  it('is not offered at the site limit', () => {
    const d = structuredClone(bad);
    d.sites.push({
      ...d.sites[3]!,
      id: 'a0000000-0000-4000-8000-0000000000e2',
      host: 'outfitter-supply.com',
    });
    expect(doc(d).getElementById('add-site')).toBeNull();
    expect(doc(d).querySelector('a[href="#add-site"]')).toBeNull();
  });
});

describe('the headline and Getting started', () => {
  it('Open Fix appears once', () => {
    // The first result is in: both cards name Fix 01.
    const d = doc(bad, BAD_ACCOUNT, '2026-10-25T02:45:00Z');
    expect(d.querySelector('[data-v2-step="fix"]')?.textContent).toContain('Fix 01, ranked first');
    const opens = [...d.querySelectorAll('a')].filter((a) => a.textContent === 'Open Fix 01');
    expect(opens).toHaveLength(1);
    expect(opens[0]!.closest('[data-v2-situation]')).not.toBeNull();
  });
});

describe('Getting started', () => {
  it('draws the four steps with a tick on each done one, and no "Hide this"', () => {
    const data = proDashboardView(bad, { accountId: BAD_ACCOUNT, now: '2026-10-25T02:45:00Z' });
    const d = new JSDOM(renderToStaticMarkup(<ProDashboardScreen data={data} />)).window.document;
    const steps = [...d.querySelectorAll('[data-v2-step]')];
    expect(steps.map((s) => s.getAttribute('data-v2-step'))).toEqual([
      'site',
      'result',
      'fix',
      'alerts',
    ]);
    expect(steps.map((s) => s.querySelector('[aria-label="Done"]') !== null)).toEqual([
      true,
      true,
      false,
      false,
    ]);
    expect(d.body.textContent).not.toContain('Hide this');
    for (const a of steps.flatMap((s) => [...s.querySelectorAll('a')])) {
      expect(served(a.getAttribute('href')!), `${a.getAttribute('href')} names no page`).toBe(true);
    }
  });
});

describe('the headline card’s facts (Q1 215)', () => {
  it('renders each label with a break point after every dot and hyphen, and no other', () => {
    const labels = [...doc().querySelectorAll('[data-v2-fact-value]')].map(
      (v) => v.previousElementSibling!,
    );
    expect(labels.length).toBeGreaterThan(0);
    for (const l of labels) {
      const before = [...l.querySelectorAll('wbr')].map((w) => w.previousSibling?.textContent);
      const breaks = (l.textContent!.match(/[.-](?=.)/g) ?? []).length;
      expect(before).toHaveLength(breaks);
      for (const t of before) expect(t).toMatch(/[.-]$/);
    }
  });
});
