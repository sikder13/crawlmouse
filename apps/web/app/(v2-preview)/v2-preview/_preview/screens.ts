/**
 * What each screen preview renders, from the contract fixtures. Kept in one place so the preview
 * pages are one line each and the tests can render exactly what the pages render.
 */
import type { FixtureDataset } from '@crawlmouse/types/v2';
import type { SlackFailure } from '../../../../lib/v2/account/slack-failure';
import { ALL_SHOWN, type Features } from '../../../../lib/v2/features';
import { fixture } from '../../../../lib/v2/fixtures';
import { stateAt } from '../../../../lib/v2/progress';
import { CHECKS, recording } from '../../../../lib/v2/recordings';
import { homeView } from '../../../../lib/v2/view/home';
import { mapDrawing } from '../../../../lib/v2/view/map';
import { resultStateView, resultView, type ResultPageView } from '../../../../lib/v2/view/result';
import { alertsView } from '../../../../lib/v2/view/alerts';
import {
  alertsTabView,
  incidentView,
  type AlertsLinks,
  type AlertsTab,
} from '../../../../lib/v2/view/incidents';
import { freePlanActions } from '../../../../lib/v2/view/free-plan';
import { storedIncidentView } from '../../../../lib/v2/view/stored-incident';
import type {
  IncidentDelivery,
  IncidentHistory,
  StoredIncident,
} from '../../../../lib/v2/monitor/incident-stored';
import { BOARD_INCIDENT_ID, boardFor } from '../../../../lib/fixtures/v2/monitoring-board';
import { changesLogView } from '../../../../lib/v2/view/changes-log';
import { competitorsView } from '../../../../lib/v2/view/competitors';
import { reportsView } from '../../../../lib/v2/view/reports';
import { deleteStepView, settingsView } from '../../../../lib/v2/view/settings';
import { trialEndView, trialEndViewer, trialEndedView } from '../../../../lib/v2/view/trial-end';
import {
  deployHooksView,
  integrationsView,
  keptWebhookView,
  toolsScope,
  webhookView,
  type StoredHook,
  type StoredWebhook,
} from '../../../../lib/v2/view/integrations';
import type { DeletionFlow, DeletionLinkView } from '../../../../lib/v2/account/deletion-link';
import type { EmailLinkView } from '../../../../lib/v2/account/email-change-page';
import { maskEmail } from '../../../../lib/auth/mask-email';
import { UNSUBSCRIBE_COPY, type UnsubscribePageView } from '../../../../lib/v2/mail/unsubscribe';
import {
  ACCOUNT_VIEWERS,
  BAD_ACCOUNT_ID,
  DATASET,
  SITE_OF,
  freeBackDataset,
  freeBackViewer,
  STAND_IN_FREE_ACCOUNT,
} from './accounts';
import { fixHref } from './fixes';
import { MAP_PATHS, segmentHrefs } from './segments';

/**
 * Home's data: the bad site's first audit, its example the bad-site recording at its end.
 * `features`: what the Goal 1 switch hides; the preview page passes `shownFeatures()`.
 */
export function homePreview(features: Features = ALL_SHOWN) {
  return homeView(
    fixture('bad-site'),
    CHECKS.badFirstAudit,
    { map: mapDrawing('bad-site'), end: stateAt(recording('bad-site').events, Infinity) },
    features,
  );
}

/** The challenged-site fixture's other checks, which stand in for the Result page's states. */
export const STATE_CHECKS = {
  /** Kestrel Creative's first site, queued for its first audit. */
  empty: 'c0000000-0000-4000-8000-0000000000dd',
  /** granitepeak.example's scheduled re-check, which failed. */
  error: 'c0000000-0000-4000-8000-0000000000cb',
} as const;

/**
 * bad-site with every fix estimated to move neither grade, which no contract fixture holds (S-653). A
 * stand-in built from the fixture, not a fixture record.
 */
function noGainDataset(): FixtureDataset {
  const d = fixture('bad-site');
  return {
    ...d,
    fixes: d.fixes.map((f) => ({
      ...f,
      effect: {
        ...f.effect,
        technical_seo: 0,
        technical_seo_pending_on: [],
        ai_readability: 0,
        ai_readability_pending_on: [],
        absorbed_by: null,
      },
    })),
  };
}

/**
 * bad-site where the recommended fix shares its title with a fix to another template, which no contract
 * fixture holds (issue #791). A stand-in built from the fixture, not a fixture record.
 */
function sharedTitleDataset(): FixtureDataset {
  const d = fixture('bad-site');
  const title = 'Server-render pages under /shop/';
  return {
    ...d,
    fixes: d.fixes.flatMap((f) => {
      // The edge fix's effect is set below the template fixes', so a template fix leads.
      if (f.type === 'edge_rule_blocks_crawler')
        return [{ ...f, rank: 3, effect: { ...f.effect, ai_readability: 6 } }];
      if (f.type !== 'client_rendered_template') return [f];
      return [
        { ...f, rank: 1, title },
        {
          ...f,
          id: 'f0000000-0000-4000-8000-0000000000f1',
          number: 16,
          rank: 2,
          title,
          template_key: '/collections/{slug}',
          effect: { ...f.effect, ai_readability: 9 },
        },
      ];
    }),
  };
}

export const RESULT_PREVIEWS = {
  'bad-site': () =>
    resultView(fixture('bad-site'), CHECKS.badFirstAudit, {
      map: mapDrawing('bad-site'),
      asFirstSeen: true,
      segmentHref: segmentHrefs('bad-site').segment,
      fixHref: fixHref(CHECKS.badFirstAudit),
      mapHref: MAP_PATHS['bad-site'].hubs,
    }),
  // Fixes to make, and none that moves a grade: the first card and the verdict recommend none.
  'no-gain': () =>
    resultView(noGainDataset(), CHECKS.badFirstAudit, {
      map: mapDrawing('bad-site'),
      asFirstSeen: true,
      segmentHref: segmentHrefs('bad-site').segment,
      fixHref: fixHref(CHECKS.badFirstAudit),
      mapHref: MAP_PATHS['bad-site'].hubs,
    }),
  // Two fixes share a title: the first card names its template, as its table row does.
  'shared-title': () =>
    resultView(sharedTitleDataset(), CHECKS.badFirstAudit, {
      map: mapDrawing('bad-site'),
      asFirstSeen: true,
      segmentHref: segmentHrefs('bad-site').segment,
      fixHref: fixHref(CHECKS.badFirstAudit),
      mapHref: MAP_PATHS['bad-site'].hubs,
    }),
  clean: () =>
    resultView(fixture('clean-site'), CHECKS.cleanFirstAudit, {
      map: mapDrawing('clean-site'),
      segmentHref: segmentHrefs('clean').segment,
      fixHref: fixHref(CHECKS.cleanFirstAudit),
      mapHref: MAP_PATHS.clean.hubs,
    }),
  challenged: () =>
    resultView(fixture('challenged-site'), CHECKS.challengedFirstAudit, {
      map: mapDrawing('challenged-site'),
      segmentHref: segmentHrefs('challenged').segment,
      fixHref: fixHref(CHECKS.challengedFirstAudit),
      mapHref: MAP_PATHS.challenged.hubs,
    }),
  loading: (): ResultPageView => ({ state: 'loading' }),
  empty: () => resultStateView(fixture('challenged-site'), STATE_CHECKS.empty),
  error: () => resultStateView(fixture('challenged-site'), STATE_CHECKS.error),
  // The clean-site result viewed at the moment it expires.
  expired: () => {
    const d = fixture('clean-site');
    const at = d.checks.find((c) => c.id === CHECKS.cleanFirstAudit)!.expires_at!;
    return resultStateView(d, CHECKS.cleanFirstAudit, at);
  },
} satisfies Record<string, () => ResultPageView>;

export type ResultPreview = keyof typeof RESULT_PREVIEWS;

// ── CC-27: the account screens after the dashboard and the site page ──────────────────────────

/** A preview page's query: the filters a link set, as Next hands them over. */
export type PreviewQuery = Record<string, string | string[] | undefined>;

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** The Changes log's preview path: its filter links point back at it. */
export const CHANGES_LOG_PATH = '/v2-preview/screens/changes-log';

/** The Changes log on bad-site, read as Final-Dashboard reads it, filtered by the page's query. */
export const changesLogPreview = (query: PreviewQuery = {}) =>
  changesLogView(
    fixture('bad-site'),
    ACCOUNT_VIEWERS.home(),
    { site: one(query.site), kind: one(query.kind), since: one(query.since) },
    CHANGES_LOG_PATH,
  );

/**
 * Alerts: on bad-site as Final-Dashboard reads it (Final-Alerts), and on CC-26's stand-in Free
 * account over clean-site, which has no rules and has sent nothing (Slack gated).
 */
export const alertsPreview = (name: 'home' | 'clean', slackFailure: SlackFailure | null = null) =>
  alertsView(fixture(DATASET[name]), ACCOUNT_VIEWERS[name](), undefined, slackFailure);

/** Alerts when the last Slack alert did not arrive: its words and red state at every width (Q1 210). */
export const alertsSlackFailedPreview = () =>
  alertsPreview('home', { code: 'slack_410', at: '2026-10-30T10:04:00.000Z' });

/** Alerts with the monitoring UI on (issue #646): its tabs' and incident's preview paths. */
const INCIDENTS_LINKS: AlertsLinks = {
  tab: {
    incidents: '/v2-preview/screens/incidents',
    rules: '/v2-preview/screens/incidents/rules',
    sent: '/v2-preview/screens/incidents/sent',
  },
  incident: () => '/v2-preview/screens/incidents/incident',
};

/** The boards' records in bad-site's shell, or in the stand-in Free account's, one tab open. */
export const alertsTabPreview = (tab: AlertsTab, name: 'home' | 'clean' = 'home') => {
  const { records, shell } = boardFor(fixture(DATASET[name]), ACCOUNT_VIEWERS[name]());
  return alertsTabView(records, shell, tab, INCIDENTS_LINKS);
};

/** Alerts for the stand-in Free account, which may still start its trial. */
export const alertsFreePlanPreview = () => {
  const { state, state_history } = STAND_IN_FREE_ACCOUNT;
  return {
    shell: boardFor(fixture(DATASET.clean), ACCOUNT_VIEWERS.clean()).shell,
    actions: freePlanActions({
      seat: { role: 'owner' },
      account: { state, stateHistory: state_history },
    }),
  };
};

/** The boards' urgent incident, open and unanswered. */
export const incidentPreview = () => {
  const { records, shell } = boardFor(fixture(DATASET.home), ACCOUNT_VIEWERS.home());
  return incidentView(records, shell, BOARD_INCIDENT_ID, INCIDENTS_LINKS)!;
};

export const STORED_INCIDENT_ID = '1c000000-0000-4000-8000-000000000001';

/** A stored incident, open and unanswered, as its row holds it (issue #717); `more` changes it. */
export const storedIncidentPreview = (
  more: { incident?: Partial<StoredIncident>; history?: IncidentHistory } = {},
) =>
  storedIncidentView(
    fixture(DATASET.home),
    ACCOUNT_VIEWERS.home(),
    {
      site: {
        id: '50000000-0000-4000-8000-000000000001',
        accountId: BAD_ACCOUNT_ID,
        host: 'example-outfitter.com',
      },
      incident: {
        id: STORED_INCIDENT_ID,
        site_id: '50000000-0000-4000-8000-000000000001',
        cause_key: 'GPTBot:robots',
        level: 'urgent',
        opened_at: '2026-10-29T14:02:00.000Z',
        last_seen_at: '2026-10-29T14:02:00.000Z',
        acknowledged_by: null,
        acknowledged_at: null,
        acknowledged_note: null,
        accepted_by: null,
        accepted_at: null,
        accepted_note: null,
        closed_at: null,
        close_reason: null,
        five_part: {
          what_changed: 'robots.txt now tells GPTBot to stay out of every page.',
          where: 'https://example-outfitter.com/robots.txt',
          likely_cause: 'An edit to robots.txt added a rule for GPTBot.',
          next_step: 'Remove the Disallow line for GPTBot.',
          what_tested: 'We read robots.txt twice, 2 minutes apart.',
        },
        ...more.incident,
      },
      history: more.history,
    },
    { ...INCIDENTS_LINKS, incident: () => '/v2-preview/screens/incidents/stored/confirm' },
  );

/** One message of the preview's history: sent a minute after it was recorded, or not at all. */
const message = (
  n: number,
  created_at: string,
  over: Pick<IncidentDelivery, 'channel' | 'destination_label' | 'status'> &
    Partial<IncidentDelivery>,
): IncidentDelivery => ({
  id: `1d000000-0000-4000-8000-00000000000${n}`,
  message_kind: 'opened',
  reason: null,
  created_at,
  sent_at: null,
  ...over,
});

/** The stored incident taken, recovered, and told of: a message in each state (issue #726). */
export const storedIncidentHistoryPreview = () =>
  storedIncidentPreview({
    incident: {
      acknowledged_by: '5ea70000-0000-4000-8000-000000000001',
      acknowledged_at: '2026-10-29T14:21:00.000Z',
      closed_at: '2026-10-29T18:05:00.000Z',
      close_reason: 'recovered',
    },
    history: {
      read: true,
      more: false,
      deliveries: [
        message(5, '2026-10-29T18:06:00.000Z', {
          message_kind: 'recovered',
          channel: 'email',
          destination_label: 'm…@example-outfitter.com',
          status: 'pending',
        }),
        message(4, '2026-10-29T14:03:00.000Z', {
          channel: 'webhook',
          destination_label: null,
          status: 'suppressed',
          reason: 'daily_cap',
        }),
        message(3, '2026-10-29T14:03:00.000Z', {
          channel: 'slack',
          destination_label: '#site-alerts',
          status: 'failed',
          reason: 'slack_404',
        }),
        message(2, '2026-10-29T14:03:00.000Z', {
          channel: 'email',
          destination_label: 'd…@example-outfitter.com',
          status: 'failed',
          reason: 'bounced',
        }),
        message(1, '2026-10-29T14:03:00.000Z', {
          channel: 'email',
          destination_label: 'm…@example-outfitter.com',
          status: 'sent',
          sent_at: '2026-10-29T14:04:00.000Z',
        }),
      ],
    },
  });

/** Competitors on bad-site: one site compared, the others with no competitor named (issue #500). */
export const competitorsPreview = () =>
  competitorsView(fixture(DATASET.home), ACCOUNT_VIEWERS.home());

/** Reports: its preview paths, which the site picker reloads. */
export const REPORTS_PATHS = {
  home: '/v2-preview/screens/reports',
  withheld: '/v2-preview/screens/reports/agency',
} as const;

/**
 * Reports: on bad-site (Final-Reports), and on Northwind's Agency account over challenged-site,
 * whose client reports exercise the Scheduled list (owner ruling 8). `?site=` picks the site.
 */
export const reportsPreview = (name: keyof typeof REPORTS_PATHS, query: PreviewQuery = {}) =>
  reportsView(
    fixture(DATASET[name]),
    ACCOUNT_VIEWERS[name](),
    { site: one(query.site) },
    REPORTS_PATHS[name],
  );

/** Settings: on bad-site (Final-Settings), and on CC-26's stand-in Free account. */
export const settingsPreview = (name: 'home' | 'clean') =>
  settingsView(fixture(DATASET[name]), ACCOUNT_VIEWERS[name]());

/**
 * Trial ending on bad-site, read at the trial's reminder: three days before trial_ends_at, after the
 * fixture's as_of (SPEC 27 renders what the fixture holds between the two moments). The
 * challenged-site variant was dropped (owner ruling 2): no account there has a trial that overlaps a
 * withheld result.
 */
export const trialEndPreview = () => {
  const d = fixture('bad-site');
  return trialEndView(d, trialEndViewer(d, BAD_ACCOUNT_ID));
};

/** The step “Delete…” opens, on bad-site (owner ruling 12). */
export const deletePreview = () => deleteStepView(fixture(DATASET.home), ACCOUNT_VIEWERS.home());

// ── Issue #423: baselines for live routes the harness cannot open without a session or database ──

/** Settings › Plan on bad-site, the plan card as the owner reads it on day 9 of the Pro trial. */
export const planPreview = () =>
  settingsView(fixture(DATASET.home), ACCOUNT_VIEWERS.home(), { rail: 'Plan & billing' });

/** Settings › Integrations on bad-site, with a Slack webhook connected (its last four, WXYZ). */
export const integrationsPreview = () =>
  integrationsView(fixture(DATASET.home), ACCOUNT_VIEWERS.home(), 'WXYZ', 'owner');

// ── Issue #767: the same page with V2_WEBHOOKS_AND_DEPLOY_HOOKS on ──

const PREVIEW_WEBHOOK: StoredWebhook = {
  url_host: 'hooks.example-outfitter.com',
  url_last4: 'ouse',
  enabled: true,
  include_recovery: false,
  consecutive_failures: 0,
  last_delivered_at: '2026-10-29T21:48:00Z',
  last_http_status: 200,
};
const OUTFITTER_HOOK: StoredHook = {
  site_id: SITE_OF.home,
  label: null,
  last_fired_at: '2026-10-28T18:12:00Z',
};
/** example-outfitter.com's account has this site too. */
const SECOND_SITE = '50000000-0000-4000-8000-000000000002';

/** What the page shows once, as made-up values no route accepts. */
const PREVIEW_ONCE = 'cmwh_preview-only-made-up-value-that-signs-nothing';
const PREVIEW_ADDRESS = `https://crawlmouse.com/api/hooks/deploy/${SECOND_SITE}.preview-only-made-up-value-no-route-takes`;

/**
 * The webhook and the deploy hooks under that Slack card: `none` with nothing stored, `saved` with a
 * webhook that leaves recoveries out and one site's address, and `created` just after both were made.
 */
export function integrationToolsPreview(state: 'none' | 'saved' | 'created') {
  const { sites, zone } = toolsScope(fixture(DATASET.home), ACCOUNT_VIEWERS.home());
  const created = state === 'created';
  const webhook: StoredWebhook | null =
    state === 'none'
      ? null
      : created
        ? { ...PREVIEW_WEBHOOK, include_recovery: true, last_delivered_at: null }
        : PREVIEW_WEBHOOK;
  const made: StoredHook = { site_id: SECOND_SITE, label: null, last_fired_at: null };
  const hooks = state === 'none' ? [] : created ? [OUTFITTER_HOOK, made] : [OUTFITTER_HOOK];
  return {
    data: integrationsPreview(),
    tools: {
      webhook: webhookView(webhook, zone),
      kept: null,
      hooks: deployHooksView(sites, hooks, zone, true),
      ...(created
        ? { justCreated: { secret: PREVIEW_ONCE, addresses: { [SECOND_SITE]: PREVIEW_ADDRESS } } }
        : {}),
    },
  };
}

/** The page on CC-26's stand-in Free account, whose owner kept a webhook from an earlier paid plan. */
export const integrationsKeptPreview = () => ({
  data: integrationsView(fixture(DATASET.clean), ACCOUNT_VIEWERS.clean(), null, 'owner'),
  tools: { webhook: null, kept: keptWebhookView(PREVIEW_WEBHOOK), hooks: null },
});

/**
 * Settings of an agency, read by its owner acting in it: Northwind Digital on challenged-site. The
 * sign-in address and Delete belong to the owner's own account, so neither is offered (CC-31 D2b);
 * the owner's personal account is not in the fixture, so no switch to it is offered either.
 */
export const settingsAgencyPreview = () =>
  settingsView(fixture(DATASET.withheld), ACCOUNT_VIEWERS.withheld(), {
    notOwnAccount: { personalAccountId: null },
  });

/** The unsubscribe page as an alert email's footer link opens it: the ask, with its one button. */
export const unsubscribePreview = (): UnsubscribePageView => ({
  state: 'ask',
  kind: 'alerts',
  text: UNSUBSCRIBE_COPY.ask.alerts,
  token: 'preview.token',
});

/** The page the address-change link opens, ready to confirm the new address, masked as live. */
export const emailChangePreview = (): EmailLinkView => ({
  state: 'ready',
  address: maskEmail('ops@example-outfitter.com')!,
});

/**
 * The page a deletion's confirmation link (`deleteConfirm`) or restore link (`restore`) opens, with
 * a working link: bad-site's account, its Pro trial's subscription trialing; restorable until the
 * end of the 30-day window.
 */
export const deletionPreview = (flow: DeletionFlow): DeletionLinkView => ({
  ok: true,
  accounts: [
    {
      id: BAD_ACCOUNT_ID,
      host: 'example-outfitter.com',
      subscription: flow === 'deleteConfirm' ? 'trialing' : null,
    },
  ],
  purgeAfter: flow === 'restore' ? '2026-12-08T00:00:00.000Z' : null,
});

/** Trial ended: bad-site the day after its Pro trial ended unpaid, back on Free. */
export const trialEndedPreview = () => {
  const view = trialEndedView(freeBackDataset(), freeBackViewer());
  if (view === null) throw new Error('bad-site back on Free has no ended trial to show');
  return view;
};

/** Each CC-27 preview: the fixture it reads, who reads it and when, and its view model. */
export const CC27_PREVIEWS = {
  '/v2-preview/screens/alerts': {
    fixture: DATASET.home,
    viewer: ACCOUNT_VIEWERS.home,
    view: () => alertsPreview('home'),
  },
  '/v2-preview/screens/alerts/free': {
    fixture: DATASET.clean,
    viewer: ACCOUNT_VIEWERS.clean,
    view: () => alertsPreview('clean'),
  },
  '/v2-preview/screens/reports': {
    fixture: DATASET.home,
    viewer: ACCOUNT_VIEWERS.home,
    view: () => reportsPreview('home'),
  },
  '/v2-preview/screens/reports/agency': {
    fixture: DATASET.withheld,
    viewer: ACCOUNT_VIEWERS.withheld,
    view: () => reportsPreview('withheld'),
  },
  '/v2-preview/screens/settings': {
    fixture: DATASET.home,
    viewer: ACCOUNT_VIEWERS.home,
    view: () => settingsPreview('home'),
  },
  '/v2-preview/screens/settings/free': {
    fixture: DATASET.clean,
    viewer: ACCOUNT_VIEWERS.clean,
    view: () => settingsPreview('clean'),
  },
  '/v2-preview/screens/settings/delete': {
    fixture: DATASET.home,
    viewer: ACCOUNT_VIEWERS.home,
    view: deletePreview,
  },
  '/v2-preview/screens/trial-end': {
    fixture: 'bad-site',
    viewer: () => trialEndViewer(fixture('bad-site'), BAD_ACCOUNT_ID),
    view: trialEndPreview,
  },
  '/v2-preview/screens/changes-log': {
    fixture: DATASET.home,
    viewer: ACCOUNT_VIEWERS.home,
    view: () => changesLogPreview(),
  },
} as const;
