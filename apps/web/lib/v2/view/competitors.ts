/**
 * The Competitors page as data (issue #500): each of the reader's sites with the competitors named
 * for it, and the comparison stored on its checks. It reads what is stored and requests nothing.
 */
import { instant, type Site } from '@crawlmouse/types/v2';
import { normalizeDomain } from '../../domain';
import { COMPETITORS_COPY as COPY } from '../copy/competitors';
import { dayDate } from '../format';
import {
  primarySites,
  readerRole,
  resultChecks,
  runsSites,
  viewAt,
  type AccountDataset,
  type AccountView,
  type Viewer,
} from './account';
import { SITE_SETTINGS_ANCHOR, action, type ActionView } from './account-actions';
import { accountShellView, type ShellView } from './account-shell';
import { zoneOf } from './checks';
import { comparisonView, type CompetitorView } from './segment/signals';

export interface NamedCompetitorView {
  host: string;
  /** The stored comparison, or null when there is none to show. */
  comparison: Pick<CompetitorView, 'rows' | 'verdict'> | null;
  /** The check the comparison is from, or why there is none. */
  note: string;
}

export interface CompetitorSiteView {
  key: string;
  host: string;
  /** "1 competitor named"; null when none is. */
  sub: string | null;
  named: NamedCompetitorView[];
  /** What to do when no competitor is named; null when one is. */
  empty: string | null;
  /** Where a competitor is added or changed; null for a reader who can do neither. */
  action: ActionView | null;
}

export interface CompetitorsView {
  shell: ShellView;
  title: string;
  line: string;
  sites: CompetitorSiteView[];
}

/** The hosts named for a site, each once, without `www.` told apart. */
function namedHosts(site: Site): string[] {
  const seen = new Set<string>();
  return site.competitor_hosts.filter((h) => {
    const key = normalizeDomain(h);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** The newest result of the site that holds a comparison with `host`, and that comparison. */
function storedComparison(v: AccountView, site: Site, host: string) {
  const key = normalizeDomain(host);
  for (const check of resultChecks(v, site.id).reverse()) {
    const snapshot = check.competitors.find((c) => normalizeDomain(c.host) === key);
    if (snapshot) return { check, snapshot };
  }
  return null;
}

function siteCompetitors(v: AccountView, site: Site): CompetitorSiteView {
  // A plan that compares none sees the first as Signals shows it, with the Pro figures held.
  const allowed = v.gates.competitorsPerSite > 0 ? v.account.limits.competitors_per_site : 0;
  const held = allowed === 0;
  const hosts = namedHosts(site);
  const named = hosts.map((host, i): NamedCompetitorView => {
    const stored = i < Math.max(allowed, 1) ? storedComparison(v, site, host) : null;
    if (stored) {
      const { rows, verdict } = comparisonView(stored.check, stored.snapshot, held);
      return {
        host,
        comparison: { rows, verdict },
        note: COPY.comparedOn(dayDate(stored.check.finished_at!, zoneOf(v))),
      };
    }
    return { host, comparison: null, note: i < allowed ? COPY.waiting : COPY.notInPlan };
  });

  const context = COPY.forSite(site.host);
  const settings = (label: string) =>
    action('sitePage', label, { id: site.id }, { query: `#${SITE_SETTINGS_ANCHOR}`, context });
  const base = {
    key: site.id,
    host: site.host,
    sub: hosts.length ? COPY.named(hosts.length) : null,
    named,
  };
  // The site page draws its settings, the competitor row among them, on a paid tier and once a
  // check has ended with a result: anywhere else its link would lead to no field.
  if (held) {
    return {
      ...base,
      empty: hosts.length ? null : COPY.empty.plan,
      // Settings › Plan answers the owner only.
      action: readerRole(v) === 'owner' ? action('plan', COPY.plan, {}, { context }) : null,
    };
  }
  if (!resultChecks(v, site.id).length) {
    return {
      ...base,
      empty: hosts.length ? null : COPY.empty.firstCheck,
      action: action('sitePage', COPY.openSite, { id: site.id }, { context }),
    };
  }
  if (!runsSites(v)) {
    return {
      ...base,
      empty: hosts.length ? null : COPY.empty.member,
      action: action('sitePage', COPY.openSite, { id: site.id }, { context }),
    };
  }
  return {
    ...base,
    empty: hosts.length ? null : COPY.empty.add,
    action: settings(hosts.length ? COPY.change : COPY.add),
  };
}

export function competitorsView(d: AccountDataset, viewer: Viewer): CompetitorsView {
  const v = viewAt(d, viewer);
  const sites = primarySites(v)
    .sort(
      (a, b) =>
        // The sites with a competitor named first, then the oldest first.
        Number(b.competitor_hosts.length > 0) - Number(a.competitor_hosts.length > 0) ||
        instant(a.created_at) - instant(b.created_at) ||
        a.id.localeCompare(b.id),
    )
    .map((s) => siteCompetitors(v, s));
  // The page's one orange element: adding a competitor to the first site that has none.
  const next = sites.find((s) => s.action?.label === COPY.add);
  const words = sites.some((s) => s.named.length) ? 'named' : 'none';
  return {
    shell: accountShellView(v, 'Competitors', { role: readerRole(v) ?? 'developer' }),
    title: COPY.title[words],
    line: COPY.line[words],
    sites: sites.map((s) => (s === next ? { ...s, action: { ...s.action!, primary: true } } : s)),
  };
}
