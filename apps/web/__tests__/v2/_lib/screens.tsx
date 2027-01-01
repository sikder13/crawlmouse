/**
 * Every screen preview as an element, built the way its page builds it, so a test renders exactly
 * what the preview serves.
 */
import { HomeScreen } from '../../../components/v2/screens/home/HomeScreen';
import { ALL_SHOWN } from '../../../lib/v2/features';
import { homePage } from '../../../components/v2/screens/home/home-page';
import { CrawlScreen } from '../../../components/v2/screens/crawl/CrawlScreen';
import { ResultScreen } from '../../../components/v2/screens/result/ResultScreen';
import { ResultState } from '../../../components/v2/screens/result/ResultStates';
import {
  DashboardFirstScreen,
  DashboardScreen,
} from '../../../components/v2/screens/dashboard/DashboardScreen';
import { SectionsSkeleton } from '../../../components/v2/screens/support/RouteSkeleton';
import { SiteScreen } from '../../../components/v2/screens/site/SiteScreen';
import { FirstCheckScreen } from '../../../components/v2/screens/site/FirstCheckScreen';
import { AccountStateScreen } from '../../../components/v2/screens/account/AccountStateScreen';
import {
  dashboardPastDuePreview,
  dashboardPreview,
  freeBackDataset,
  freeBackViewer,
  freeChangeViewer,
  freeFirstViewer,
  freePausedDataset,
  freeProvenDataset,
  freeProvenViewer,
  freeRechecksViewer,
  firstCheckPreview,
  noSiteEarlierPreview,
  noSitePreview,
  shellPreview,
  sitePreview,
  siteRunningPreview,
  siteRunningShell,
} from '../../../app/(v2-preview)/v2-preview/_preview/accounts';
import { ShareControlPreview } from '../../../app/(v2-preview)/v2-preview/_preview/ShareControlPreview';
import { dashboardView } from '../../../lib/v2/view/dashboard';
import { fixture } from '../../../lib/v2/fixtures';
import { crawlProps } from '../../../app/(v2-preview)/v2-preview/_preview/CrawlPreview';
import {
  RESULT_PREVIEWS,
  type ResultPreview,
  alertsFreePlanPreview,
  alertsPreview,
  alertsSlackFailedPreview,
  alertsTabPreview,
  incidentPreview,
  STORED_INCIDENT_ID,
  storedIncidentHistoryPreview,
  storedIncidentPreview,
  changesLogPreview,
  competitorsPreview,
  reportsPreview,
  deletePreview,
  integrationsPreview,
  integrationsKeptPreview,
  integrationToolsPreview,
  planPreview,
  settingsAgencyPreview,
  settingsPreview,
  trialEndPreview,
} from '../../../app/(v2-preview)/v2-preview/_preview/screens';
import { PlanScreen } from '../../../components/v2/screens/settings/PlanScreen';
import { IntegrationsScreen } from '../../../components/v2/screens/integrations/IntegrationsScreen';
import type { RecordingName } from '../../../lib/v2/recordings';
import {
  ChangesHistoryPreview,
  SegmentPreview,
} from '../../../app/(v2-preview)/v2-preview/_preview/SegmentPreview';
import type {
  ChangesHistory,
  SegmentVariant,
} from '../../../app/(v2-preview)/v2-preview/_preview/segments';
import type { SegmentKey } from '../../../lib/v2/view/segment/frame';
import { AlertsScreen } from '../../../components/v2/screens/alerts/AlertsScreen';
import { AlertsFreePlan } from '../../../components/v2/screens/alerts/AlertsFreePlan';
import { AlertsTabs } from '../../../components/v2/screens/alerts/AlertsTabs';
import { IncidentConfirm } from '../../../components/v2/screens/alerts/IncidentConfirm';
import { IncidentScreen } from '../../../components/v2/screens/alerts/IncidentScreen';
import { ReportsScreen } from '../../../components/v2/screens/reports/ReportsScreen';
import { SettingsScreen } from '../../../components/v2/screens/settings/SettingsScreen';
import { DeleteScreen } from '../../../components/v2/screens/settings/DeleteScreen';
import { TrialEndScreen } from '../../../components/v2/screens/trial-end/TrialEndScreen';
import { ChangesLogScreen } from '../../../components/v2/screens/changes-log/ChangesLogScreen';
import { CompetitorsScreen } from '../../../components/v2/screens/competitors/CompetitorsScreen';
import { siteStatusPreview } from '../../../app/(v2-preview)/v2-preview/_preview/monitoring-status';
import { TIMELINE_PREVIEWS } from '../../../app/(v2-preview)/v2-preview/_preview/timeline';
import { TimelinePreviewScreen } from '../../../app/(v2-preview)/v2-preview/_preview/timeline-screen';
import { WatchedPages } from '../../../components/v2/screens/site/WatchedPages';
import {
  WATCHED_PAGES_PREVIEWS,
  watchedPagesPreview,
} from '../../../app/(v2-preview)/v2-preview/_preview/watched-pages';
import { InviteScreen } from '../../../components/v2/screens/invite/InviteScreen';
import { SeatsScreen } from '../../../components/v2/screens/seats/SeatsScreen';
import { ProofScreen } from '../../../components/v2/screens/proof/ProofScreen';
import { RecipientLinkScreen } from '../../../components/v2/screens/share/RecipientLinkScreen';
import {
  REPORT_LINK_PREVIEWS,
  type ReportLinkPreview,
} from '../../../app/(v2-preview)/v2-preview/_preview/report-link';
import {
  PROOF_PREVIEWS,
  proofPreview,
  type ProofPreview,
} from '../../../app/(v2-preview)/v2-preview/_preview/proof';
import {
  INVITE_PREVIEWS,
  SEATS_PREVIEWS,
  seatsPreview,
  type InvitePreview,
  type SeatsPreview,
} from '../../../app/(v2-preview)/v2-preview/_preview/seats';
import { BeforeAfterScreen } from '../../../components/v2/screens/agency/BeforeAfterScreen';
import { ClientScreen } from '../../../components/v2/screens/agency/ClientScreen';
import { MatrixScreen } from '../../../components/v2/screens/agency/MatrixScreen';
import { ClientReportsScreen } from '../../../components/v2/screens/agency/ReportsScreen';
import { FixAccountScreen } from '../../../components/v2/screens/fix-account/FixAccountScreen';
import {
  FIX_ACCOUNT_NAMES,
  FIX_ACCOUNT_PREVIEWS,
} from '../../../app/(v2-preview)/v2-preview/_preview/fix-account';
import {
  AGENCY_PREVIEWS,
  BEFORE_AFTER_PREVIEWS,
  CLIENT_PREVIEWS,
  agencyPreview,
  beforeAfterPreview,
  clientPreview,
  type AgencyPreview,
  type BeforeAfterPreview,
  type ClientPreview,
} from '../../../app/(v2-preview)/v2-preview/_preview/agency';
import {
  CLIENT_REPORTS_PREVIEWS,
  clientReportsPreview,
  type ClientReportsPreview,
} from '../../../app/(v2-preview)/v2-preview/_preview/agency-reports';

import {
  proofListEmptyPreview,
  proofListPreview,
  proofReportFilePreview,
  proofReportPreview,
  routingPreview,
  routingToolsPreview,
  todayPastDuePreview,
  todayPreview,
} from '../../../app/(v2-preview)/v2-preview/_preview/boards';
import { TodayBoard } from '../../../components/v2/screens/agency/TodayBoard';
import { ProofListScreen } from '../../../components/v2/screens/reports-proof/ProofListScreen';
import { ProofReportScreen } from '../../../components/v2/screens/reports-proof/ProofReportScreen';

export const homeData = () => homePage(ALL_SHOWN);

export const homeElement = () => <HomeScreen {...homePage(ALL_SHOWN)} />;

export function resultElement(name: ResultPreview) {
  const data = RESULT_PREVIEWS[name]();
  return data.state === 'result' ? <ResultScreen data={data} /> : <ResultState data={data} />;
}

export const RESULT_NAMES = Object.keys(RESULT_PREVIEWS) as ResultPreview[];

export const crawlElement = (name: RecordingName, at?: string) => (
  <CrawlScreen {...crawlProps(name, { at })} />
);

export const SEGMENT_VARIANTS: SegmentVariant[] = ['bad-site', 'clean', 'challenged'];

export const segmentElement = (segment: SegmentKey, variant: SegmentVariant) => (
  <SegmentPreview segment={segment} variant={variant} />
);

export const changesHistoryElement = (name: ChangesHistory) => (
  <ChangesHistoryPreview name={name} />
);

/** The account screens' previews, by registry path, built as their pages build them. */
export const ACCOUNT_ELEMENTS: Record<string, () => React.ReactElement> = {
  '/v2-preview/screens/dashboard/day0': () => <DashboardScreen data={dashboardPreview('day0')} />,
  '/v2-preview/screens/dashboard': () => <DashboardScreen data={dashboardPreview('home')} />,
  '/v2-preview/screens/dashboard/clean': () => <DashboardScreen data={dashboardPreview('clean')} />,
  '/v2-preview/screens/dashboard/withheld': () => (
    <DashboardScreen data={dashboardPreview('withheld')} />
  ),
  '/v2-preview/screens/dashboard/past-due': () => (
    <DashboardScreen data={dashboardPastDuePreview()} />
  ),
  // Issue #773: its first screen, while the sections under it are read.
  '/v2-preview/screens/dashboard/rest-loading': () => (
    <DashboardFirstScreen data={dashboardPreview('withheld')}>
      <SectionsSkeleton label="the rest of the dashboard" />
    </DashboardFirstScreen>
  ),
  '/v2-preview/screens/dashboard/free': () => (
    <DashboardScreen data={dashboardView(freeBackDataset(), freeBackViewer())} />
  ),
  '/v2-preview/screens/dashboard/free-first': () => (
    <DashboardScreen data={dashboardView(fixture('bad-site'), freeFirstViewer())} />
  ),
  '/v2-preview/screens/dashboard/free-proven': () => (
    <DashboardScreen data={dashboardView(freeProvenDataset(), freeProvenViewer())} />
  ),
  '/v2-preview/screens/dashboard/free-change': () => (
    <DashboardScreen data={dashboardView(fixture('bad-site'), freeChangeViewer())} />
  ),
  '/v2-preview/screens/dashboard/free-paused': () => (
    <DashboardScreen data={dashboardView(freePausedDataset(), freeBackViewer())} />
  ),
  '/v2-preview/screens/dashboard/free-rechecks': () => (
    <DashboardScreen data={dashboardView(fixture('bad-site'), freeRechecksViewer())} />
  ),
  ...Object.fromEntries(
    FIX_ACCOUNT_NAMES.map((n) => [
      `/v2-preview/screens/fix-account/${n}`,
      () => <FixAccountScreen data={FIX_ACCOUNT_PREVIEWS[n]()} />,
    ]),
  ),
  '/v2-preview/screens/site': () => (
    <SiteScreen data={sitePreview('home')} shell={shellPreview('home')} />
  ),
  '/v2-preview/screens/site/clean': () => (
    <SiteScreen data={sitePreview('clean')} shell={shellPreview('clean')} />
  ),
  '/v2-preview/screens/site/withheld': () => (
    <SiteScreen data={sitePreview('withheld')} shell={shellPreview('withheld')} />
  ),
  '/v2-preview/screens/site/running': () => (
    <SiteScreen data={siteRunningPreview()} shell={siteRunningShell()} />
  ),
  // Issue #770: the site page with its public link's expiry.
  '/v2-preview/screens/site/share-link': () => (
    <ShareControlPreview>
      <SiteScreen data={sitePreview('home')} shell={shellPreview('home')} />
    </ShareControlPreview>
  ),
  // Issue #696: the site page with its monitoring status.
  '/v2-preview/screens/site/status': () => (
    <SiteScreen
      data={sitePreview('home')}
      shell={shellPreview('home')}
      monitoring={siteStatusPreview('incident')}
    />
  ),
  '/v2-preview/screens/site/status-unchecked': () => (
    <SiteScreen
      data={sitePreview('home')}
      shell={shellPreview('home')}
      monitoring={siteStatusPreview('unchecked')}
    />
  ),
  // CC-26b: the states a live account reaches that no fixture moment holds.
  '/v2-preview/screens/dashboard/no-site': () => <DashboardScreen data={noSitePreview()} />,
  // CC-36 D5: a viewer who used v1.
  '/v2-preview/screens/dashboard/earlier': () => <DashboardScreen data={noSiteEarlierPreview()} />,
  '/v2-preview/screens/site/first-check': () => <FirstCheckScreen data={firstCheckPreview()} />,
  '/v2-preview/screens/dashboard/no-account': () => <AccountStateScreen state="no_account" />,
  '/v2-preview/screens/dashboard/ambiguous': () => <AccountStateScreen state="ambiguous" />,
};

/**
 * CC-27's account screens, listed apart from CC-26's so each step's previews are named by the step.
 * The verdict-copy guard and account-control-names.test.tsx read both maps.
 */
export const CC27_ELEMENTS: Record<string, () => React.ReactElement> = {
  '/v2-preview/screens/changes-log': () => <ChangesLogScreen data={changesLogPreview()} />,
  '/v2-preview/screens/competitors': () => <CompetitorsScreen data={competitorsPreview()} />,
  '/v2-preview/screens/alerts': () => <AlertsScreen data={alertsPreview('home')} />,
  '/v2-preview/screens/alerts/free': () => <AlertsScreen data={alertsPreview('clean')} />,
  '/v2-preview/screens/alerts/slack-failed': () => (
    <AlertsScreen data={alertsSlackFailedPreview()} />
  ),
  '/v2-preview/screens/reports': () => <ReportsScreen data={reportsPreview('home')} />,
  '/v2-preview/screens/reports/agency': () => <ReportsScreen data={reportsPreview('withheld')} />,
  '/v2-preview/screens/settings': () => <SettingsScreen data={settingsPreview('home')} />,
  '/v2-preview/screens/settings/free': () => <SettingsScreen data={settingsPreview('clean')} />,
  '/v2-preview/screens/settings/delete': () => <DeleteScreen data={deletePreview()} />,
  '/v2-preview/screens/trial-end': () => <TrialEndScreen data={trialEndPreview()} />,
  // Issue #423: the Settings pages the safety net added previews of.
  '/v2-preview/screens/settings/plan': () => <PlanScreen data={planPreview()} />,
  '/v2-preview/screens/settings/integrations': () => (
    <IntegrationsScreen data={integrationsPreview()} />
  ),
  // Issue #767: the same page with the webhook and the deploy hooks.
  '/v2-preview/screens/settings/integrations/tools': () => (
    <IntegrationsScreen {...integrationToolsPreview('none')} />
  ),
  '/v2-preview/screens/settings/integrations/tools/saved': () => (
    <IntegrationsScreen {...integrationToolsPreview('saved')} />
  ),
  '/v2-preview/screens/settings/integrations/tools/created': () => (
    <IntegrationsScreen {...integrationToolsPreview('created')} />
  ),
  '/v2-preview/screens/settings/integrations/tools/free': () => (
    <IntegrationsScreen {...integrationsKeptPreview()} />
  ),
  '/v2-preview/screens/settings/agency': () => <SettingsScreen data={settingsAgencyPreview()} />,
};

/** Issue #646: Alerts as incidents, rules and the sent log, and one incident, by registry path. */
export const MONITORING_ELEMENTS: Record<string, () => React.ReactElement> = {
  '/v2-preview/screens/incidents': () => <AlertsTabs data={alertsTabPreview('incidents')} />,
  '/v2-preview/screens/incidents/free': () => <AlertsFreePlan {...alertsFreePlanPreview()} />,
  '/v2-preview/screens/incidents/rules': () => <AlertsTabs data={alertsTabPreview('rules')} />,
  '/v2-preview/screens/incidents/sent': () => <AlertsTabs data={alertsTabPreview('sent')} />,
  '/v2-preview/screens/incidents/incident': () => <IncidentScreen data={incidentPreview()} />,
  // Issue #696: the Timeline.
  ...Object.fromEntries(
    Object.entries(TIMELINE_PREVIEWS).map(([path, state]) => [
      path,
      () => <TimelinePreviewScreen state={state} />,
    ]),
  ),
  '/v2-preview/screens/incidents/stored': () => <IncidentScreen data={storedIncidentPreview()} />,
  '/v2-preview/screens/incidents/stored/confirm': () => (
    <IncidentScreen
      data={storedIncidentPreview()}
      confirm={<IncidentConfirm incidentId={STORED_INCIDENT_ID} action="acknowledge" />}
    />
  ),
  '/v2-preview/screens/incidents/stored/history': () => (
    <IncidentScreen data={storedIncidentHistoryPreview()} />
  ),
  ...Object.fromEntries(
    Object.entries(WATCHED_PAGES_PREVIEWS).map(([path, state]) => [
      path,
      () => <WatchedPages data={watchedPagesPreview(state)} />,
    ]),
  ),
};

/** CC-31 workstream B2: the proof page, by registry path. */
export const CC31_PROOF_ELEMENTS: Record<string, () => React.ReactElement> = Object.fromEntries(
  (Object.keys(PROOF_PREVIEWS) as ProofPreview[]).map((path) => [
    path,
    () => <ProofScreen data={proofPreview(path)} />,
  ]),
);

/** CC-31 workstream B2: the page a client report's recipient lands on, by registry path. */
export const CC31_REPORT_LINK_ELEMENTS: Record<string, () => React.ReactElement> =
  Object.fromEntries(
    (Object.keys(REPORT_LINK_PREVIEWS) as ReportLinkPreview[]).map((path) => [
      path,
      () => <RecipientLinkScreen data={REPORT_LINK_PREVIEWS[path]()} />,
    ]),
  );

/** CC-31 workstream A: the Seats screen and the invitation page, by registry path. */
export const CC31_SEAT_ELEMENTS: Record<string, () => React.ReactElement> = {
  ...Object.fromEntries(
    (Object.keys(SEATS_PREVIEWS) as SeatsPreview[]).map((path) => [
      path,
      () => <SeatsScreen data={seatsPreview(path)} />,
    ]),
  ),
  ...Object.fromEntries(
    (Object.keys(INVITE_PREVIEWS) as InvitePreview[]).map((path) => [
      path,
      () => <InviteScreen data={INVITE_PREVIEWS[path]()} />,
    ]),
  ),
};

/** Issue #647's screens, from the boards' fixtures. */
export const BOARD_ELEMENTS: Record<string, () => React.ReactElement> = {
  '/v2-preview/screens/agency/today': () => <TodayBoard data={todayPreview()} />,
  '/v2-preview/screens/agency/today/none': () => <TodayBoard data={todayPreview([])} />,
  '/v2-preview/screens/agency/today/past-due': () => <TodayBoard data={todayPastDuePreview()} />,
  '/v2-preview/screens/settings/integrations/agency': () => (
    <IntegrationsScreen {...routingPreview()} />
  ),
  '/v2-preview/screens/settings/integrations/agency/form': () => (
    <IntegrationsScreen {...routingPreview(true)} />
  ),
  '/v2-preview/screens/settings/integrations/agency/tools': () => (
    <IntegrationsScreen {...routingToolsPreview()} />
  ),
  '/v2-preview/screens/reports/proof-list': () => <ProofListScreen data={proofListPreview()} />,
  '/v2-preview/screens/reports/proof-list/none': () => (
    <ProofListScreen data={proofListEmptyPreview()} />
  ),
  '/v2-preview/screens/reports/proof-report': () => (
    <ProofReportScreen data={proofReportPreview()} />
  ),
  '/v2-preview/screens/reports/proof-report/make': () => (
    <ProofReportScreen data={proofReportFilePreview('make')} />
  ),
  '/v2-preview/screens/reports/proof-report/made': () => (
    <ProofReportScreen data={proofReportFilePreview('made')} />
  ),
  '/v2-preview/screens/reports/proof-report/shared': () => (
    <ProofReportScreen data={proofReportFilePreview('shared')} />
  ),
};

/** CC-31's agency screens: each state of the client matrix, the client page, and client reports. */
export const CC31_ELEMENTS: Record<string, () => React.ReactElement> = {
  ...Object.fromEntries(
    (Object.keys(AGENCY_PREVIEWS) as AgencyPreview[]).map((path) => [
      path,
      () => <MatrixScreen data={agencyPreview(path)} />,
    ]),
  ),
  ...Object.fromEntries(
    (Object.keys(CLIENT_PREVIEWS) as ClientPreview[]).map((path) => [
      path,
      () => {
        const data = clientPreview(path);
        if (data?.kind !== 'client') throw new Error(`${path} has no client page to render`);
        return <ClientScreen data={data} />;
      },
    ]),
  ),
  ...Object.fromEntries(
    (Object.keys(BEFORE_AFTER_PREVIEWS) as BeforeAfterPreview[]).map((path) => [
      path,
      () => <BeforeAfterScreen data={beforeAfterPreview(path)} />,
    ]),
  ),
  ...Object.fromEntries(
    (Object.keys(CLIENT_REPORTS_PREVIEWS) as ClientReportsPreview[]).map((path) => [
      path,
      () => <ClientReportsScreen data={clientReportsPreview(path)} />,
    ]),
  ),
};
