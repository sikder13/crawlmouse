/**
 * Every v2 preview page. The index page links these, the visual harness screenshots these, and a
 * test fails if a page exists that is not listed here or an entry has no page.
 */
export interface PreviewEntry {
  path: string;
  name: string;
  kind: 'primitive' | 'screen';
  /**
   * For a screen that changes as a recording plays: the moments the visual harness opens it at,
   * as query strings, each with the number of orange elements it shows then (rule 3).
   */
  moments?: { name: string; query: string; orange: 0 | 1; accents?: readonly string[] }[];
  /**
   * A screen with no action for the reader shows no orange element; one otherwise. The approved
   * Home (note 057) shows four: its two "Start the audit" buttons, and the Pro plan's button and
   * its "14 days free, no card" tag.
   */
  orange?: 0 | 1 | 4;
  /**
   * Where the page's finalized design file draws more than one accent control (note 111): the
   * orange elements' text, one entry per element. Rule 3 then checks the page's orange elements
   * are exactly these, in place of counting them with `orange`.
   */
  accents?: readonly string[];
  /**
   * `screen`: the page is laid out against the reader's screen (the approved Home sizes its first
   * screen and type by the viewport's height), so growing the viewport to the page's height never
   * settles. Such a page reads the screen's height from `--v2-m2-screen` (tokens.css); the harness
   * pins it to the test's screen in pixels before fitting, and shows the page with reduced motion,
   * so its final frame is drawn.
   */
  capture?: 'screen';
}

export const PREVIEWS: PreviewEntry[] = [
  { path: '/v2-preview/button', name: 'Button', kind: 'primitive' },
  { path: '/v2-preview/status-pill', name: 'StatusPill', kind: 'primitive' },
  { path: '/v2-preview/grade', name: 'Grade', kind: 'primitive' },
  { path: '/v2-preview/verdict-cell', name: 'VerdictCell', kind: 'primitive' },
  { path: '/v2-preview/coverage-line', name: 'CoverageLine', kind: 'primitive' },
  { path: '/v2-preview/card', name: 'Card', kind: 'primitive' },
  { path: '/v2-preview/table', name: 'Table', kind: 'primitive' },
  { path: '/v2-preview/field', name: 'Field', kind: 'primitive' },
  { path: '/v2-preview/select', name: 'Select', kind: 'primitive' },
  { path: '/v2-preview/switch', name: 'Switch', kind: 'primitive' },
  // Issue #663: what an incident email's link shows on the incident's page, ready to confirm.
  { path: '/v2-preview/incident-confirm', name: 'IncidentConfirm', kind: 'primitive' },
  { path: '/v2-preview/page-shell', name: 'PageShell', kind: 'primitive' },
  { path: '/v2-preview/account-shell', name: 'AccountShell', kind: 'primitive' },
  // Issue #764. tests/visual/app-shell.spec.ts opens its phone menu and draws the address there.
  {
    path: '/v2-preview/account-shell/long-email',
    name: 'AccountShell, a long email',
    kind: 'primitive',
  },
  // CC-31: the rail of a person with seats on several accounts.
  {
    path: '/v2-preview/account-shell/switcher',
    name: 'AccountSwitcher, two accounts',
    kind: 'primitive',
  },
  {
    path: '/v2-preview/account-shell/switcher/open',
    name: 'AccountSwitcher, three accounts, open',
    kind: 'primitive',
  },
  {
    path: '/v2-preview/account-shell/switcher/long',
    name: 'AccountSwitcher, a long name on the agency rail',
    kind: 'primitive',
  },
  { path: '/v2-preview/trial-card', name: 'TrialCard', kind: 'primitive' },
  { path: '/v2-preview/theme-control', name: 'ThemeControl', kind: 'primitive' },
  { path: '/v2-preview/grade-history', name: 'GradeHistory', kind: 'primitive' },
  { path: '/v2-preview/check-glyph-row', name: 'CheckGlyphRow', kind: 'primitive' },
  {
    path: '/v2-preview/screens/home',
    name: 'Final-Home',
    kind: 'screen',
    orange: 4,
    capture: 'screen',
  },
  {
    path: '/v2-preview/screens/crawl',
    name: 'Final-Crawl',
    kind: 'screen',
    // Running 3 (note 031): while it runs, the email ask's button is the page's one orange element.
    moments: [
      { name: '0-47', query: '?at=47000', orange: 1 },
      { name: '2-08', query: '?at=128000', orange: 1 },
      { name: 'end', query: '?at=end', orange: 1 },
    ],
  },
  {
    path: '/v2-preview/screens/crawl/clean',
    name: 'Crawl, clean re-run',
    kind: 'screen',
    moments: [{ name: 'now', query: '?at=end', orange: 1 }],
  },
  {
    path: '/v2-preview/screens/crawl/challenged',
    name: 'Crawl, challenged',
    kind: 'screen',
    moments: [{ name: 'end', query: '?at=end', orange: 1 }],
  },
  // CTO 056: a check that stopped with no result, on the Running 3 frame.
  { path: '/v2-preview/screens/crawl/paused', name: 'Crawl, paused', kind: 'screen', orange: 0 },
  { path: '/v2-preview/screens/crawl/failed', name: 'Crawl, failed', kind: 'screen' },
  { path: '/v2-preview/screens/crawl/expired', name: 'Crawl, expired', kind: 'screen' },
  { path: '/v2-preview/screens/result', name: 'Final-Result', kind: 'screen' },
  // S-653: fixes to make, and none that moves a grade: the page recommends none, so nothing is orange.
  {
    path: '/v2-preview/screens/result/no-gain',
    name: 'Result, no fix moves a grade',
    kind: 'screen',
    orange: 0,
  },
  // Issue #791: the recommended fix shares its title with another fix.
  {
    path: '/v2-preview/screens/result/shared-title',
    name: 'Result, two fixes share a title',
    kind: 'screen',
  },
  { path: '/v2-preview/screens/result/clean', name: 'Result, clean bill', kind: 'screen' },
  { path: '/v2-preview/screens/result/challenged', name: 'Result, withheld', kind: 'screen' },
  {
    path: '/v2-preview/screens/result/loading',
    name: 'Result, loading',
    kind: 'screen',
    orange: 0,
  },
  { path: '/v2-preview/screens/result/empty', name: 'Result, not started', kind: 'screen' },
  { path: '/v2-preview/screens/result/error', name: 'Result, failed', kind: 'screen' },
  { path: '/v2-preview/screens/result/expired', name: 'Result, expired', kind: 'screen' },
  { path: '/v2-preview/screens/segment/access', name: 'Final-Segment', kind: 'screen' },
  {
    path: '/v2-preview/screens/segment/access/clean',
    name: 'Crawler access, clean bill',
    kind: 'screen',
  },
  {
    path: '/v2-preview/screens/segment/access/challenged',
    name: 'Crawler access, withheld',
    kind: 'screen',
  },
  { path: '/v2-preview/screens/segment/nojs', name: 'Final-Seg-JS', kind: 'screen' },
  {
    path: '/v2-preview/screens/segment/nojs/clean',
    name: 'Without JavaScript, clean bill',
    kind: 'screen',
  },
  {
    path: '/v2-preview/screens/segment/nojs/challenged',
    name: 'Without JavaScript, withheld',
    kind: 'screen',
  },
  { path: '/v2-preview/screens/segment/structure', name: 'Final-Seg-Structure', kind: 'screen' },
  {
    path: '/v2-preview/screens/segment/structure/clean',
    name: 'Structure, clean bill',
    kind: 'screen',
  },
  {
    path: '/v2-preview/screens/segment/structure/challenged',
    name: 'Structure, withheld',
    kind: 'screen',
  },
  { path: '/v2-preview/screens/segment/links', name: 'Links and pages', kind: 'screen' },
  {
    path: '/v2-preview/screens/segment/links/clean',
    name: 'Links and pages, clean bill',
    kind: 'screen',
  },
  {
    path: '/v2-preview/screens/segment/links/challenged',
    name: 'Links and pages, withheld',
    kind: 'screen',
  },
  {
    path: '/v2-preview/screens/segment/links/built',
    name: 'Links and pages, a broken link',
    kind: 'screen',
  },
  { path: '/v2-preview/screens/segment/content', name: 'Final-Seg-Content', kind: 'screen' },
  {
    path: '/v2-preview/screens/segment/content/clean',
    name: 'Content, clean bill',
    kind: 'screen',
  },
  {
    path: '/v2-preview/screens/segment/content/challenged',
    name: 'Content, withheld',
    kind: 'screen',
  },
  { path: '/v2-preview/screens/segment/signals', name: 'Final-Seg-Signals', kind: 'screen' },
  {
    path: '/v2-preview/screens/segment/signals/clean',
    name: 'Signals, clean bill',
    kind: 'screen',
  },
  {
    path: '/v2-preview/screens/segment/signals/challenged',
    name: 'Signals, withheld',
    kind: 'screen',
  },
  { path: '/v2-preview/screens/segment/changes', name: 'Final-Seg-Changes', kind: 'screen' },
  {
    path: '/v2-preview/screens/segment/changes/clean',
    name: 'Changes, clean bill',
    kind: 'screen',
  },
  // An account keeps the challenged site: no keep bar, and nothing on the page to act on.
  {
    path: '/v2-preview/screens/segment/changes/challenged',
    name: 'Changes, withheld',
    kind: 'screen',
    orange: 0,
  },
  {
    path: '/v2-preview/screens/segment/changes/history',
    name: 'Changes, after a re-check',
    kind: 'screen',
    orange: 0,
  },
  {
    path: '/v2-preview/screens/segment/changes/challenged-history',
    name: 'Changes, withheld, after a re-check',
    kind: 'screen',
    orange: 0,
  },
  { path: '/v2-preview/screens/fix', name: 'Final-Fix', kind: 'screen' },
  { path: '/v2-preview/screens/fix/first', name: 'Fix 1, bad site', kind: 'screen' },
  { path: '/v2-preview/screens/fix/third', name: 'Fix 3, bad site', kind: 'screen' },
  { path: '/v2-preview/screens/fix/challenged', name: 'Fix, challenged site', kind: 'screen' },
  // Behind the Pro wall the keep bar's button is the orange element.
  { path: '/v2-preview/screens/fix/locked', name: 'Fix, on Pro', kind: 'screen' },
  // A kept site's resolved fix: nothing on the page to act on.
  { path: '/v2-preview/screens/fix/resolved', name: 'Fix, resolved', kind: 'screen', orange: 0 },
  // S-14: a kept fix page's proof card, resolved, on Pro; nothing on the page to act on but a
  // quiet Retest. Its other states (?state=open|reopened|locked) are opened by
  // tests/visual/fix-cards.spec.ts.
  {
    path: '/v2-preview/screens/fix-cards',
    name: 'Fix, kept, proof card resolved',
    kind: 'screen',
    orange: 0,
  },
  { path: '/v2-preview/screens/dashboard/day0', name: 'Final-Dashboard-Day0', kind: 'screen' },
  { path: '/v2-preview/screens/dashboard', name: 'Final-Dashboard', kind: 'screen' },
  // The Pro dashboard (v2-dashboard-pro.html), S1: a week with changes, a quiet week, a payment due.
  { path: '/v2-preview/screens/dashboard-pro', name: 'Final-Dashboard-Pro', kind: 'screen' },
  {
    path: '/v2-preview/screens/dashboard-pro/quiet',
    name: 'Dashboard Pro, quiet week',
    kind: 'screen',
  },
  {
    path: '/v2-preview/screens/dashboard-pro/payfail',
    name: 'Dashboard Pro, payment due',
    kind: 'screen',
  },
  {
    path: '/v2-preview/screens/dashboard-pro/done',
    name: 'Dashboard Pro, first result',
    kind: 'screen',
  },
  {
    path: '/v2-preview/screens/dashboard-pro/waiting',
    name: 'Dashboard Pro, fix re-checking',
    kind: 'screen',
  },
  // The line over an account's first page: a plan set to end, and below an agency's failed payment.
  {
    path: '/v2-preview/screens/dashboard-pro/ending',
    name: 'Dashboard Pro, plan set to end',
    kind: 'screen',
  },
  // Issue #696, behind V2_MONITORING_UI: each watched site's monitoring status.
  {
    path: '/v2-preview/screens/dashboard-pro/status',
    name: 'Dashboard Pro, monitoring status',
    kind: 'screen',
  },
  // The Pro Reports page (v2-reports.html), S1: a PDF just made, a fix proven, no site yet.
  { path: '/v2-preview/screens/reports-pro', name: 'Final-Reports-Pro', kind: 'screen' },
  {
    path: '/v2-preview/screens/reports-pro/proof',
    name: 'Reports Pro, fix proven',
    kind: 'screen',
  },
  {
    path: '/v2-preview/screens/reports-pro/empty',
    name: 'Reports Pro, no site yet',
    kind: 'screen',
  },
  {
    path: '/v2-preview/screens/dashboard/clean',
    name: 'Dashboard, clean (stand-in Free account, H5)',
    kind: 'screen',
  },
  { path: '/v2-preview/screens/dashboard/withheld', name: 'Dashboard, withheld', kind: 'screen' },
  {
    path: '/v2-preview/screens/dashboard/past-due',
    name: 'Dashboard, agency payment failed',
    kind: 'screen',
  },
  // Issue #773: the first screen of the same account, while the sections under it are read.
  {
    path: '/v2-preview/screens/dashboard/rest-loading',
    name: 'Dashboard, the rest loading',
    kind: 'screen',
  },
  // b2: the dashboard on Free (d1 v2-dashboard-free.html), on stand-in accounts built from bad-site.
  { path: '/v2-preview/screens/dashboard/free', name: 'Dashboard, back on Free', kind: 'screen' },
  {
    path: '/v2-preview/screens/dashboard/free-first',
    name: 'Dashboard, Free, first check done',
    kind: 'screen',
  },
  {
    path: '/v2-preview/screens/dashboard/free-proven',
    name: 'Dashboard, Free, a fix proven',
    kind: 'screen',
  },
  {
    path: '/v2-preview/screens/dashboard/free-change',
    name: 'Dashboard, Free, a change the monthly check found',
    kind: 'screen',
  },
  {
    path: '/v2-preview/screens/dashboard/free-paused',
    name: 'Dashboard, Free, a second site paused',
    kind: 'screen',
  },
  {
    path: '/v2-preview/screens/dashboard/free-rechecks',
    name: 'Dashboard, Free, both re-checks used',
    kind: 'screen',
  },
  {
    path: '/v2-preview/screens/fix-account/open',
    name: 'Fix, signed in, open, Free opens it',
    kind: 'screen',
  },
  {
    path: '/v2-preview/screens/fix-account/locked',
    name: 'Fix, signed in, behind the Pro wall',
    kind: 'screen',
  },
  {
    path: '/v2-preview/screens/fix-account/rechecking',
    name: 'Fix, signed in, re-checking after Mark done',
    kind: 'screen',
  },
  {
    path: '/v2-preview/screens/fix-account/reopened',
    name: 'Fix, signed in, open again after its re-check',
    kind: 'screen',
  },
  {
    path: '/v2-preview/screens/fix-account/proven',
    name: 'Fix, signed in, fixed and proven by its re-check',
    kind: 'screen',
  },
  {
    path: '/v2-preview/screens/fix-account/no-answer',
    name: 'Fix, signed in, its re-check could not verify it',
    kind: 'screen',
  },
  { path: '/v2-preview/screens/site', name: 'Final-Site', kind: 'screen' },
  {
    path: '/v2-preview/screens/site/clean',
    name: 'Site, clean (stand-in Free account)',
    kind: 'screen',
  },
  { path: '/v2-preview/screens/site/withheld', name: 'Site, withheld', kind: 'screen' },
  { path: '/v2-preview/screens/site/running', name: 'Site, a re-check running', kind: 'screen' },
  // Issue #770: signed in, the public link's expiry in the account's zone.
  {
    path: '/v2-preview/screens/site/share-link',
    name: 'Site, public link expiry',
    kind: 'screen',
  },
  // Issue #696, behind V2_MONITORING_UI: an open incident, and a day not checked.
  { path: '/v2-preview/screens/site/status', name: 'Site, monitoring status', kind: 'screen' },
  {
    path: '/v2-preview/screens/site/status-unchecked',
    name: 'Site, monitoring status, not checked today',
    kind: 'screen',
  },
  { path: '/v2-preview/screens/dashboard/no-site', name: 'Dashboard, no site', kind: 'screen' },
  // CC-36 D5: a viewer who used v1, before a site is added.
  {
    path: '/v2-preview/screens/dashboard/earlier',
    name: 'Dashboard, no site, earlier audits',
    kind: 'screen',
  },
  {
    path: '/v2-preview/screens/site/first-check',
    name: 'Site, first check running',
    kind: 'screen',
  },
  // A sign-in the viewer cannot place on one account: nothing to act on.
  {
    path: '/v2-preview/screens/dashboard/no-account',
    name: 'Dashboard, no account',
    kind: 'screen',
    orange: 0,
  },
  {
    path: '/v2-preview/screens/dashboard/ambiguous',
    name: 'Dashboard, more than one account',
    kind: 'screen',
    orange: 0,
  },
  { path: '/v2-preview/screens/alerts', name: 'Final-Alerts', kind: 'screen' },
  // The stand-in Free account has sent nothing, so there is no open fix to act on.
  { path: '/v2-preview/screens/alerts/free', name: 'Alerts, free', kind: 'screen', orange: 0 },
  { path: '/v2-preview/screens/alerts/slack-failed', name: 'Alerts, Slack failed', kind: 'screen' },
  // Issue #646, behind V2_MONITORING_UI. Free is sent no incident: its orange element starts Pro.
  { path: '/v2-preview/screens/incidents', name: 'Incidents', kind: 'screen' },
  {
    path: '/v2-preview/screens/incidents/free',
    name: 'Incidents, free, on Pro',
    kind: 'screen',
  },
  { path: '/v2-preview/screens/incidents/rules', name: 'Incidents, the rules', kind: 'screen' },
  { path: '/v2-preview/screens/incidents/sent', name: 'Incidents, the sent log', kind: 'screen' },
  { path: '/v2-preview/screens/incidents/incident', name: 'One incident', kind: 'screen' },
  // Issue #717: the same screen with what a stored incident holds, and nothing else.
  { path: '/v2-preview/screens/incidents/stored', name: 'A stored incident', kind: 'screen' },
  // Issue #721: opened from the mail's "I'm on it", with that answer ready to confirm.
  {
    path: '/v2-preview/screens/incidents/stored/confirm',
    name: 'A stored incident, to confirm',
    kind: 'screen',
  },
  // Issue #726: who was told, a message in each state. It has recovered, so there is nothing to act on.
  {
    path: '/v2-preview/screens/incidents/stored/history',
    name: 'A stored incident, who was told',
    kind: 'screen',
    orange: 0,
  },
  { path: '/v2-preview/screens/reports', name: 'Final-Reports', kind: 'screen' },
  {
    path: '/v2-preview/screens/reports/agency',
    name: 'Reports, Agency (Northwind, owner ruling 8)',
    kind: 'screen',
  },
  { path: '/v2-preview/screens/settings', name: 'Final-Settings', kind: 'screen' },
  { path: '/v2-preview/screens/settings/free', name: 'Settings, free', kind: 'screen' },
  // Its one action deletes, which the Settings artboard draws quiet, never as the best action.
  {
    path: '/v2-preview/screens/settings/delete',
    name: 'Settings, delete (owner ruling 12)',
    kind: 'screen',
    orange: 0,
  },
  { path: '/v2-preview/screens/trial-end', name: 'Final-TrialEnd', kind: 'screen' },
  // The account Changes page, to d1/research/v2-changes.html (r5): the band's open fix is its one
  // orange element, and the band does not change with a filter.
  {
    path: '/v2-preview/screens/changes-log',
    name: 'Changes log',
    kind: 'screen',
    moments: [
      { name: 'all', query: '', orange: 1 },
      { name: 'opened', query: '?kind=opened', orange: 1 },
    ],
  },
  // Issue #696, behind V2_MONITORING_UI. The orange element opens the open incident, or on Free starts
  // Pro; with none open on a paid plan the page asks nothing of the reader.
  { path: '/v2-preview/screens/timeline', name: 'Timeline, an incident open', kind: 'screen' },
  {
    path: '/v2-preview/screens/timeline/unchanged',
    name: 'Timeline, nothing changed',
    kind: 'screen',
    orange: 0,
  },
  {
    path: '/v2-preview/screens/timeline/first',
    name: 'Timeline, the first day',
    kind: 'screen',
    orange: 0,
  },
  {
    path: '/v2-preview/screens/timeline/started',
    name: 'Timeline, results just started',
    kind: 'screen',
    orange: 0,
  },
  {
    path: '/v2-preview/screens/timeline/unchecked',
    name: 'Timeline, not checked today',
    kind: 'screen',
    orange: 0,
  },
  {
    path: '/v2-preview/screens/timeline/repeated',
    name: 'Timeline, many changes alike in a day',
    kind: 'screen',
    orange: 0,
  },
  {
    path: '/v2-preview/screens/timeline/checking',
    name: 'Timeline, Check now under way',
    kind: 'screen',
    orange: 0,
  },
  {
    path: '/v2-preview/screens/timeline/limit',
    name: 'Timeline, Check now at its limit',
    kind: 'screen',
    orange: 0,
  },
  {
    path: '/v2-preview/screens/timeline/free',
    name: 'Timeline, Free',
    kind: 'screen',
  },
  // The section's orange element is "Add page", which only an owner is offered.
  {
    path: '/v2-preview/screens/timeline/watched-pages',
    name: 'Timeline, watched pages',
    kind: 'screen',
  },
  {
    path: '/v2-preview/screens/timeline/watched-pages/empty',
    name: 'Timeline, watched pages, none yet',
    kind: 'screen',
  },
  {
    path: '/v2-preview/screens/timeline/watched-pages/read-only',
    name: 'Timeline, watched pages, read-only',
    kind: 'screen',
    orange: 0,
  },
  // Issue #500. Its orange element adds a competitor to the first site that has none.
  { path: '/v2-preview/screens/competitors', name: 'Competitors', kind: 'screen' },
  // CC-31, the agency's workspace. The matrix's orange element is setup's next step while there is
  // one, and "Add a client site" after it.
  { path: '/v2-preview/screens/agency', name: 'Final-Ag-Matrix', kind: 'screen' },
  { path: '/v2-preview/screens/agency/no-client', name: 'Clients, none yet', kind: 'screen' },
  {
    path: '/v2-preview/screens/agency/not-checked',
    name: 'Clients, one not checked yet',
    kind: 'screen',
  },
  {
    path: '/v2-preview/screens/agency/first-check',
    name: 'Clients, a first check queued',
    kind: 'screen',
  },
  { path: '/v2-preview/screens/agency/invite', name: 'Clients, one seat', kind: 'screen' },
  { path: '/v2-preview/screens/agency/report', name: 'Clients, no report sent', kind: 'screen' },
  // A seat that covers one client adds none, and setup is done: nothing here is its next action.
  {
    path: '/v2-preview/screens/agency/scoped',
    name: 'Clients, a seat that covers one',
    kind: 'screen',
    orange: 0,
  },
  { path: '/v2-preview/screens/agency/gate', name: 'Clients, below Agency', kind: 'screen' },
  {
    path: '/v2-preview/screens/agency/open',
    name: 'Clients, acting in another account',
    kind: 'screen',
  },
  { path: '/v2-preview/screens/agency/client', name: 'Final-Ag-Client', kind: 'screen' },
  {
    path: '/v2-preview/screens/agency/client/clean',
    name: 'Client, nothing open',
    kind: 'screen',
  },
  // Issue #541. The comparison asks nothing of the reader; with one check, the orange element runs
  // the second.
  {
    path: '/v2-preview/screens/agency/client/before-after',
    name: 'Client, before and after',
    kind: 'screen',
    orange: 0,
  },
  {
    path: '/v2-preview/screens/agency/client/before-after/one-check',
    name: 'Client, one check to compare',
    kind: 'screen',
  },
  // More open findings than one page of the list holds.
  {
    path: '/v2-preview/screens/agency/client/before-after/paged',
    name: 'Client, before and after, 150 open findings',
    kind: 'screen',
    orange: 0,
    moments: [
      { name: 'page-1', query: '?page=1', orange: 0 },
      { name: 'page-2', query: '?page=2', orange: 0 },
    ],
  },
  // CC-31, the agency's client reports. With each client scheduled, and for a developer, the page
  // asks nothing of the reader; else its orange element is the header's "Schedule a report for …",
  // or the open form's "Save the schedule".
  {
    path: '/v2-preview/screens/agency/reports',
    name: 'Final-Ag-Reports',
    kind: 'screen',
    orange: 0,
  },
  {
    path: '/v2-preview/screens/agency/reports/states',
    name: 'Client reports, a client in each state',
    kind: 'screen',
  },
  {
    path: '/v2-preview/screens/agency/reports/change',
    name: 'Client reports, one client’s forms open',
    kind: 'screen',
  },
  {
    path: '/v2-preview/screens/agency/reports/developer',
    name: 'Client reports, a developer',
    kind: 'screen',
    orange: 0,
  },
  {
    path: '/v2-preview/screens/agency/reports/trial',
    name: 'Client reports, the Agency trial',
    kind: 'screen',
  },
  {
    path: '/v2-preview/screens/agency/reports/gate',
    name: 'Client reports, below Agency',
    kind: 'screen',
  },
  // Issue #647, from the boards' fixtures: the Today board and per-client routing (V2_AGENCY_TODAY),
  // the reports list and a proof report (V2_PROOF_REPORTS_V1). A proof report asks nothing, nor
  // does the list before the first one.
  { path: '/v2-preview/screens/agency/today', name: 'Agency, Today', kind: 'screen' },
  {
    path: '/v2-preview/screens/agency/today/none',
    name: 'Agency, Today, no client',
    kind: 'screen',
  },
  {
    path: '/v2-preview/screens/agency/today/past-due',
    name: 'Agency, Today, payment failed',
    kind: 'screen',
  },
  {
    path: '/v2-preview/screens/settings/integrations/agency',
    name: 'Settings, Integrations, an agency’s client routes',
    kind: 'screen',
  },
  // With a client's form open, its Save is the orange element and the page's own button is not.
  {
    path: '/v2-preview/screens/settings/integrations/agency/form',
    name: 'Settings, Integrations, one client’s route open',
    kind: 'screen',
  },
  // Issue #767, V2_WEBHOOKS_AND_DEPLOY_HOOKS: the outgoing webhook and the deploy hooks under them.
  {
    path: '/v2-preview/screens/settings/integrations/agency/tools',
    name: 'Settings, Integrations, an agency’s webhook',
    kind: 'screen',
  },
  { path: '/v2-preview/screens/reports/proof-list', name: 'Proof reports', kind: 'screen' },
  {
    path: '/v2-preview/screens/reports/proof-list/none',
    name: 'Proof reports, none yet',
    kind: 'screen',
    orange: 0,
  },
  {
    path: '/v2-preview/screens/reports/proof-report',
    name: 'Proof report',
    kind: 'screen',
    orange: 0,
  },
  {
    path: '/v2-preview/screens/reports/proof-report/make',
    name: 'Proof report, no PDF made yet',
    kind: 'screen',
    orange: 0,
  },
  {
    path: '/v2-preview/screens/reports/proof-report/made',
    name: 'Proof report, its PDF made',
    kind: 'screen',
    orange: 0,
  },
  {
    path: '/v2-preview/screens/reports/proof-report/shared',
    name: 'Proof report, a share link just made',
    kind: 'screen',
    orange: 0,
  },
  { path: '/v2-preview/screens/map', name: 'Final-LinkMap', kind: 'screen' },
  { path: '/v2-preview/screens/map/all', name: 'Link map, every page', kind: 'screen' },
  // No fix to open from any page: the keep bar's button is the orange element.
  { path: '/v2-preview/screens/map/clean', name: 'Link map, clean bill', kind: 'screen' },
  // A kept site whose record holds no page: no fix link and no keep bar, so the link to the
  // section's fixes is the orange element (DESIGN-LOCK orange convention, the Next button).
  { path: '/v2-preview/screens/map/challenged', name: 'Link map, withheld', kind: 'screen' },
  { path: '/v2-preview/screens/map/large', name: 'Link map, 2,000 pages', kind: 'screen' },
  // CC-25, the account door. Sign-up's orange element is "Send my sign-in link"; Check-email
  // asks nothing of the reader but to open their inbox, so it has none (as locked).
  { path: '/v2-preview/screens/signup', name: 'Final-Signup', kind: 'screen' },
  { path: '/v2-preview/screens/signup/submitting', name: 'Sign-up, sending', kind: 'screen' },
  {
    path: '/v2-preview/screens/signup/rate-limited',
    name: 'Sign-up, rate limited',
    kind: 'screen',
  },
  {
    path: '/v2-preview/screens/check-email/from-audit',
    name: 'Final-CheckEmail',
    kind: 'screen',
    orange: 0,
  },
  {
    path: '/v2-preview/screens/check-email/named-site',
    name: 'Final-CheckEmail-NoAudit',
    kind: 'screen',
    orange: 0,
  },
  {
    path: '/v2-preview/screens/check-email/signin',
    name: 'Check-email, sign-in',
    kind: 'screen',
    orange: 0,
  },
  {
    path: '/v2-preview/screens/check-email/resending',
    name: 'Check-email, resending',
    kind: 'screen',
    orange: 0,
  },
  {
    path: '/v2-preview/screens/check-email/sent-again',
    name: 'Check-email, sent again',
    kind: 'screen',
    orange: 0,
  },
  // Lane S 7: the resend states the auth design lacked, boxed as D2's small-pages file draws them.
  {
    path: '/v2-preview/screens/check-email/person-check',
    name: 'Check-email, sending again: person check',
    kind: 'screen',
    orange: 0,
  },
  {
    path: '/v2-preview/screens/check-email/not-a-person',
    name: 'Check-email, sending again: person check failed',
    kind: 'screen',
    orange: 0,
  },
  {
    path: '/v2-preview/screens/check-email/send-failed',
    name: 'Check-email, sending again: could not send',
    kind: 'screen',
    orange: 0,
  },
  // Lane e, Log in. Its orange element is "Send my sign-in link" ("Try again" once a send failed).
  { path: '/v2-preview/screens/login', name: 'Log in', kind: 'screen' },
  { path: '/v2-preview/screens/login/person-check', name: 'Log in, person check', kind: 'screen' },
  { path: '/v2-preview/screens/login/sending', name: 'Log in, sending', kind: 'screen' },
  { path: '/v2-preview/screens/login/bad-email', name: 'Log in, email not valid', kind: 'screen' },
  {
    path: '/v2-preview/screens/login/rate-limited',
    name: 'Log in, too many links',
    kind: 'screen',
  },
  { path: '/v2-preview/screens/login/failed', name: 'Log in, could not send', kind: 'screen' },
  { path: '/v2-preview/screens/login/signed-out', name: 'Log in, just logged out', kind: 'screen' },
  {
    path: '/v2-preview/screens/login/next',
    name: 'Log in, sent here from a page that needs an account',
    kind: 'screen',
  },
  { path: '/v2-preview/screens/continue', name: 'Continue', kind: 'screen' },
  { path: '/v2-preview/screens/continue/expired', name: 'Continue, link expired', kind: 'screen' },
  // Lane S 7: a new link from the expired page, in each state D2's small-pages file draws.
  {
    path: '/v2-preview/screens/continue/expired-person-check',
    name: 'Continue, link expired: person check',
    kind: 'screen',
  },
  {
    path: '/v2-preview/screens/continue/expired-too-many',
    name: 'Continue, link expired: too many links',
    kind: 'screen',
  },
  {
    path: '/v2-preview/screens/continue/expired-not-a-person',
    name: 'Continue, link expired: person check failed',
    kind: 'screen',
  },
  {
    path: '/v2-preview/screens/continue/expired-failed',
    name: 'Continue, link expired: could not send',
    kind: 'screen',
  },
  // Lane e2: what the sign-in decided, said before going on.
  { path: '/v2-preview/screens/continue/trial', name: 'Continue, trial started', kind: 'screen' },
  { path: '/v2-preview/screens/continue/free', name: 'Continue, on Free', kind: 'screen' },
  {
    path: '/v2-preview/screens/continue/site-full',
    name: 'Continue, site not added',
    kind: 'screen',
  },
  // CC-31, seats and invitations. Seats' orange element is "Invite someone", shown to a reader who
  // may invite while a seat is free; the other three states offer no invitation.
  { path: '/v2-preview/screens/seats', name: 'Final-Ag-Seats (Northwind)', kind: 'screen' },
  {
    path: '/v2-preview/screens/seats/paid',
    name: 'Seats, Agency with its plan paid: the buy form',
    kind: 'screen',
  },
  {
    path: '/v2-preview/screens/seats/pro-full',
    name: 'Seats, Pro with no seat free',
    kind: 'screen',
    orange: 0,
  },
  { path: '/v2-preview/screens/seats/free', name: 'Seats, Free', kind: 'screen', orange: 0 },
  {
    path: '/v2-preview/screens/seats/member',
    name: 'Seats, a member who is not the owner',
    kind: 'screen',
    orange: 0,
  },
  { path: '/v2-preview/screens/invite', name: 'Invitation, signed out', kind: 'screen' },
  { path: '/v2-preview/screens/invite/signed-in', name: 'Invitation, signed in', kind: 'screen' },
  {
    path: '/v2-preview/screens/invite/mismatch',
    name: 'Invitation, another address signed in',
    kind: 'screen',
  },
  // A link that cannot be used offers nothing.
  {
    path: '/v2-preview/screens/invite/gone',
    name: 'Invitation, link cannot be used',
    kind: 'screen',
    orange: 0,
  },
  // CC-31, the proof page: a report's document, read by a client. Nothing on it is the reader's
  // action, so it shows no orange element.
  {
    path: '/v2-preview/screens/proof',
    name: 'Proof, two grades moved',
    kind: 'screen',
    orange: 0,
  },
  {
    path: '/v2-preview/screens/proof/fix',
    name: 'Proof, a fix verified',
    kind: 'screen',
    orange: 0,
  },
  {
    path: '/v2-preview/screens/proof/baseline',
    name: 'Proof, baseline',
    kind: 'screen',
    orange: 0,
  },
  // R-1, a client report on the share page: the summary, the fixes shipped and the grade trend first.
  {
    path: '/v2-preview/screens/proof/client-report',
    name: 'Proof, client report, no fixes verified',
    kind: 'screen',
    orange: 0,
  },
  {
    path: '/v2-preview/screens/proof/client-report/fixes',
    name: 'Proof, client report, a fix shipped',
    kind: 'screen',
    orange: 0,
  },
  // CC-31, the page a client report's recipient lands on. Its orange element is the one button; a
  // link that cannot be used offers nothing.
  { path: '/v2-preview/screens/report-link', name: 'Report link, confirm', kind: 'screen' },
  { path: '/v2-preview/screens/report-link/pause', name: 'Report link, pause', kind: 'screen' },
  {
    path: '/v2-preview/screens/report-link/gone',
    name: 'Report link, cannot be used',
    kind: 'screen',
    orange: 0,
  },
  // CC-29: Pricing's orange element is the Pro button (DESIGN-LOCK §6); signed in with the Pro trial
  // used, it is the Pro checkout. The Agency trial's is "Start a 14-day trial"; a used trial shows no
  // form and asks nothing of the reader.
  // Pricing and Product: the accents pricing-hifi.html and product-v2.html draw (note 111): the Pro
  // card, the feature table's Pro button and the closing form; the hero form, the plans' Pro button
  // and the closing form.
  {
    path: '/v2-preview/screens/pricing',
    name: 'Final-Pricing',
    kind: 'screen',
    accents: ['Start with 14 days of Pro', 'Start with 14 days of Pro', 'Start the audit'],
  },
  {
    path: '/v2-preview/screens/pricing/signed-in',
    name: 'Pricing, signed in',
    kind: 'screen',
    accents: ['Choose Pro', 'Choose Pro', 'Start the audit'],
  },
  // S-644: V2_DIRECT_BUY on. The buy buttons are outlined, so the orange elements are the same ones.
  {
    path: '/v2-preview/screens/pricing/buy',
    name: 'Pricing, with the buy buttons',
    kind: 'screen',
    accents: ['Start with 14 days of Pro', 'Start with 14 days of Pro', 'Start the audit'],
  },
  {
    path: '/v2-preview/screens/home/buy',
    name: 'Home, with the buy buttons',
    kind: 'screen',
    orange: 4,
    capture: 'screen',
  },
  // The four public pages with every sprint feature on for everyone (`sprintPublic`, all true). What
  // it adds has no button of its own, so the orange elements are the ones each page has without it.
  {
    path: '/v2-preview/screens/pricing/sprint',
    name: 'Pricing, the sprint on',
    kind: 'screen',
    accents: ['Start with 14 days of Pro', 'Start with 14 days of Pro', 'Start the audit'],
  },
  { path: '/v2-preview/screens/agencies/sprint', name: 'Agencies, the sprint on', kind: 'screen' },
  {
    path: '/v2-preview/screens/product/sprint',
    name: 'Product, the sprint on',
    kind: 'screen',
    accents: ['Start the audit', 'Start with 14 days of Pro', 'Start the audit'],
  },
  {
    path: '/v2-preview/screens/home/sprint',
    name: 'Home, the sprint on',
    kind: 'screen',
    orange: 4,
    capture: 'screen',
  },
  {
    path: '/v2-preview/screens/refunds',
    name: 'Refunds and cancelling',
    kind: 'screen',
    orange: 0,
  },
  { path: '/v2-preview/screens/agency-trial', name: 'Final-AgencyTrial', kind: 'screen' },
  {
    path: '/v2-preview/screens/agency-trial/returning',
    name: 'Agency trial, Checkout did not finish',
    kind: 'screen',
  },
  {
    path: '/v2-preview/screens/agency-trial/used',
    name: 'Agency trial, used',
    kind: 'screen',
    orange: 0,
  },
  {
    path: '/v2-preview/screens/agency-trial/held',
    name: 'Agency trial, on the trial: its billing and Cancel',
    kind: 'screen',
    orange: 0,
  },
  // CC-29 workstream C. For agencies' orange element is the trial button; Developers' is the
  // closing audit's button. The /check pages have no artboard: each is the Home screen's parts,
  // with the hero form's button orange.
  { path: '/v2-preview/screens/agencies', name: 'Final-Agencies', kind: 'screen' },
  // Note 030, the Product page: one moment per hero state.
  {
    path: '/v2-preview/screens/product',
    name: 'Final-Product',
    kind: 'screen',
    accents: ['Start the audit', 'Start with 14 days of Pro', 'Start the audit'],
    moments: [
      { name: 'thin', query: '?s=thin', orange: 1 },
      { name: 'ch', query: '?s=ch', orange: 1 },
      { name: 'bad', query: '?s=bad', orange: 1 },
      { name: 'ok', query: '?s=ok', orange: 1 },
    ],
  },
  { path: '/v2-preview/screens/developers', name: 'Final-Developers', kind: 'screen' },
  { path: '/v2-preview/screens/check/gptbot', name: 'Check: is GPTBot blocked?', kind: 'screen' },
  {
    path: '/v2-preview/screens/check/javascript',
    name: 'Check: readable without JavaScript?',
    kind: 'screen',
  },
  { path: '/v2-preview/screens/check/robots-ai', name: 'Check: robots.txt for AI', kind: 'screen' },
  // CC-29 workstream B: the shared report. Its orange element is the audit form's "Start the audit".
  { path: '/v2-preview/screens/public-report', name: 'Final-Public', kind: 'screen' },
  {
    path: '/v2-preview/screens/public-report/withheld',
    name: 'Public report, withheld',
    kind: 'screen',
  },
  // CC-33: the help centre asks nothing of the reader, so nothing on it is orange; the error
  // screen's orange element is "Try again".
  { path: '/v2-preview/screens/help', name: 'Help', kind: 'screen', orange: 0 },
  { path: '/v2-preview/screens/help-article', name: 'Help article', kind: 'screen', orange: 0 },
  // Issues #664 and #665: words and links, no primary action, so nothing on either is orange.
  { path: '/v2-preview/screens/about', name: 'About page', kind: 'screen', orange: 0 },
  { path: '/v2-preview/screens/contact', name: 'Contact page', kind: 'screen', orange: 0 },
  { path: '/v2-preview/screens/error', name: 'Error screen', kind: 'screen' },
  // U-1: a signed-in segment's error state (SegmentError), and its loading state in each of the
  // shared skeleton's shapes. A skeleton asks nothing of the reader, so nothing on it is orange.
  { path: '/v2-preview/screens/error/segment', name: 'Error screen, a segment', kind: 'screen' },
  {
    path: '/v2-preview/screens/loading/list',
    name: 'Loading, a list page',
    kind: 'screen',
    orange: 0,
  },
  {
    path: '/v2-preview/screens/loading/detail',
    name: 'Loading, a detail page',
    kind: 'screen',
    orange: 0,
  },
  {
    path: '/v2-preview/screens/loading/settings',
    name: 'Loading, settings',
    kind: 'screen',
    orange: 0,
  },
  {
    path: '/v2-preview/screens/loading/document',
    name: 'Loading, a report',
    kind: 'screen',
    orange: 0,
  },
  // Issue #423: live routes that need a session or a database, rendered from the fixtures so each
  // has a baseline before v1 is removed (SAFETY_NET_PATHS, below). The orange element is the primary
  // action: the account form's Save, the unsubscribe and link pages' one button, and Trial ended's.
  // The plan card on a trial with no card, and a connected Slack card, have no primary action.
  { path: '/v2-preview/screens/unsubscribe', name: 'Unsubscribe, alerts', kind: 'screen' },
  {
    path: '/v2-preview/screens/settings/plan',
    name: 'Settings, Plan',
    kind: 'screen',
    orange: 0,
  },
  {
    path: '/v2-preview/screens/settings/integrations',
    name: 'Settings, Integrations, Slack connected',
    kind: 'screen',
    orange: 0,
  },
  // Issue #767, V2_WEBHOOKS_AND_DEPLOY_HOOKS: nothing stored, a webhook and one site's hook, and both
  // just created, with the values shown once made up; then Free with a webhook kept from a paid plan.
  // None has a primary action.
  {
    path: '/v2-preview/screens/settings/integrations/tools',
    name: 'Settings, Integrations, no webhook yet',
    kind: 'screen',
    orange: 0,
  },
  {
    path: '/v2-preview/screens/settings/integrations/tools/saved',
    name: 'Settings, Integrations, a webhook and a hook',
    kind: 'screen',
    orange: 0,
  },
  {
    path: '/v2-preview/screens/settings/integrations/tools/created',
    name: 'Settings, Integrations, just created',
    kind: 'screen',
    orange: 0,
  },
  {
    path: '/v2-preview/screens/settings/integrations/tools/free',
    name: 'Settings, Integrations, a webhook kept on Free',
    kind: 'screen',
    orange: 0,
  },
  {
    path: '/v2-preview/screens/settings/agency',
    name: 'Settings, an agency (Northwind)',
    kind: 'screen',
  },
  {
    path: '/v2-preview/screens/account/email',
    name: 'Change of sign-in address, ready',
    kind: 'screen',
  },
  { path: '/v2-preview/screens/account/delete', name: 'Delete link, ready', kind: 'screen' },
  { path: '/v2-preview/screens/account/restore', name: 'Restore link, ready', kind: 'screen' },
  { path: '/v2-preview/screens/trial-ended', name: 'Trial ended, back on Free', kind: 'screen' },
  // S-643: the running audit with V2_RUNNING_FIRST_RESULTS on. Its orange element is the email request's.
  {
    path: '/v2-preview/screens/crawl/first-results',
    name: 'Crawl, first results and the email request',
    kind: 'screen',
  },
];

/**
 * The previews issue #423 added for live routes with no baseline: the visual harness draws these at
 * the six test widths (390, 800, 1024, 1180, 1280, 1440), light and dark, and runs its font, canvas,
 * reduced-motion and axe checks on each. Issue #726 added the stored incident's history, whose live
 * page needs a session and a database too.
 */
export const SAFETY_NET_PATHS: readonly string[] = [
  '/v2-preview/screens/unsubscribe',
  '/v2-preview/screens/settings/plan',
  '/v2-preview/screens/settings/integrations',
  '/v2-preview/screens/settings/agency',
  '/v2-preview/screens/account/email',
  '/v2-preview/screens/account/delete',
  '/v2-preview/screens/account/restore',
  '/v2-preview/screens/trial-ended',
  '/v2-preview/screens/incidents/stored/history',
];
