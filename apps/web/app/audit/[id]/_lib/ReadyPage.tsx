import '../../../../styles/v2/tokens.css';
import type { Route } from 'next';
import { notFound, redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { AuditEvent, AuditPageProvider } from '../../../../components/v2/screens/result/AuditPage';
import { AuditNotice } from '../../../../components/v2/screens/result/ResultStates';
import { ExplorerScreen } from '../../../../components/v2/screens/map/ExplorerScreen';
import type { NoticeView } from '../../../../components/v2/screens/account/Notice';
import { noticeLine } from '../../../../lib/v2/copy/notices';
import { LiveActions } from '../../../../components/v2/screens/account/LiveActions';
import {
  FixScreen,
  type FixProofMount,
  type FixTicketView,
} from '../../../../components/v2/screens/fix/FixScreen';
import {
  FIX_PROOF_CARD_COPY,
  fixProofCard,
  fixProofPreview,
} from '../../../../lib/v2/view/fix-proof-card';
import { cameAfter, fixResultEvent } from '../../../../lib/v2/view/fix-result-event';
import { PageRefresh } from '../../../../components/v2/screens/fix/PageRefresh';
import { RETEST_ANCHOR } from '../../../../lib/v2/copy/fix-workspace';
import { siteUrl } from '../../../../lib/site-url';
import { pageResultFromRow } from '../../../../lib/v2/pipeline/rows';
import type { PageResult } from '@crawlmouse/types/v2';
import { AccessScreen } from '../../../../components/v2/screens/segment/AccessScreen';
import { ChangesScreen } from '../../../../components/v2/screens/segment/ChangesScreen';
import { ContentScreen } from '../../../../components/v2/screens/segment/ContentScreen';
import { LinksScreen } from '../../../../components/v2/screens/segment/LinksScreen';
import { NoJsScreen } from '../../../../components/v2/screens/segment/NoJsScreen';
import { SignalsScreen } from '../../../../components/v2/screens/segment/SignalsScreen';
import { StructureScreen } from '../../../../components/v2/screens/segment/StructureScreen';
import { SeatTheme } from '../../../../components/v2/SeatTheme';
import { sessionSeat } from '../../../../lib/v2/account/session-theme';
import {
  readFullRenderControl,
  type FullRenderControlView,
} from '../../../../lib/v2/account/full-render';
import { supabaseAdmin } from '../../../../lib/supabase/admin';
import { findCheck } from '../../../../lib/v2/fixtures';
import { supportMailto } from '../../../../lib/v2/support/mailto';
import { emailDeveloperAction } from '../../../../lib/v2/view/account-actions';
import { TICKETS_PER_ACCOUNT } from '../../../../lib/v2/account/ticket-limits';
import { supabaseFixesStore } from '../../../../lib/v2/account/fixes-store';
import { TICKET_COPY } from '../../../../lib/v2/copy/ticket';
import { fixView } from '../../../../lib/v2/view/fix';
import { fixTicket } from '../../../../lib/v2/view/fix-ticket';
import { isFreeFix } from '../../../../lib/v2/view/free-fixes';
import { linkMapView } from '../../../../lib/v2/view/link-map';
import { accessView } from '../../../../lib/v2/view/segment/access';
import { changesView } from '../../../../lib/v2/view/segment/changes';
import { contentView } from '../../../../lib/v2/view/segment/content';
import type { SegmentKey } from '../../../../lib/v2/view/segment/frame';
import { linksView } from '../../../../lib/v2/view/segment/links';
import { nojsView } from '../../../../lib/v2/view/segment/nojs';
import { signalsView } from '../../../../lib/v2/view/segment/signals';
import { structureView } from '../../../../lib/v2/view/segment/structure';
import { checkPageRows, readAudit, siteCheckRows } from './access';
import type { EdgeRead } from '../../../../lib/v2/pipeline/load';
import { fixReadOf, type FixRead } from '../../../../lib/v2/pipeline/load-fixes';
import {
  recheckAfterMark,
  type RecheckAfterMark,
} from '../../../../lib/v2/view/recheck-after-mark';
import { auditHrefs } from './hrefs';
import { auditPage, viewOptions, type ReadyCheck } from './page-data';

/**
 * The ready check a sub-page of an audit shows. An id that names no readable check is a 404; a
 * check that is not graded (waiting, failed, expired) has one page, the overview, which says so.
 */
export async function readyAudit(
  id: string,
  edges: EdgeRead,
  fixes: FixRead = 'all',
): Promise<ReadyCheck> {
  const read = await readAudit(id, edges, fixes);
  if (read === null) notFound();
  if (read.state !== 'ready') redirect(auditHrefs(read.checkId).overview as Route);
  return read;
}

/** One segment's screen for a ready check, its times in `zone`; UTC when null. */
export function segmentScreen(
  read: ReadyCheck,
  segment: SegmentKey,
  fullRender: FullRenderControlView | null = null,
  zone: string | null = null,
): ReactNode {
  const args = [read.dataset, read.checkId, viewOptions(read, zone)] as const;
  switch (segment) {
    case 'access':
      return <AccessScreen data={accessView(...args)} />;
    case 'nojs':
      return <NoJsScreen data={nojsView(...args)} fullRender={fullRender} />;
    case 'structure':
      return <StructureScreen data={structureView(...args, read.map)} />;
    case 'links':
      return <LinksScreen data={linksView(...args)} />;
    case 'content':
      return <ContentScreen data={contentView(...args)} />;
    case 'signals':
      return <SignalsScreen data={signalsView(...args)} />;
    case 'changes':
      return <ChangesScreen data={changesView(...args)} />;
  }
}

/**
 * A segment page's body: the screen, told which audit page it is on. It is a live page, so its
 * forms post: the CSV export of a kept audit, and the without-JavaScript page's full-render button,
 * an ActionControl, which stops its submit outside LiveActions (full-render-live.dom.test.tsx).
 */
export function SegmentBody({
  read,
  segment,
  fullRender = null,
  zone = null,
}: {
  read: ReadyCheck;
  segment: SegmentKey;
  fullRender?: FullRenderControlView | null;
  zone?: string | null;
}) {
  return (
    <AuditPageProvider page={auditPage(read.checkId, 'segment')}>
      {/* A live page: its account actions (the CSV export of a kept audit) submit. */}
      <LiveActions>{segmentScreen(read, segment, fullRender, zone)}</LiveActions>
    </AuditPageProvider>
  );
}

/**
 * Row 17: the full-render control (Pro, Agency) or the plan line (Free) on the Without-JS page of a
 * kept site's audit, whose reader `readableCheck` has found to be a member; none on an anonymous one.
 * A read that fails shows no control and never fails the page, as the seat theme's does.
 */
export async function nojsFullRender(read: ReadyCheck): Promise<FullRenderControlView | null> {
  if (!read.kept) return null;
  const check = findCheck(read.dataset, read.checkId);
  const accountId = read.dataset.sites.find((s) => s.id === check.site_id)?.account_id ?? null;
  if (accountId === null) return null;
  try {
    return await readFullRenderControl(supabaseAdmin(), accountId, check.site_id, Date.now());
  } catch {
    return null;
  }
}

export async function SegmentPage({ id, segment }: { id: string; segment: SegmentKey }) {
  // The theme is read beside the audit, with the zone of the reader's account in the same call, and
  // never fails the page (session-theme.ts).
  // Every segment's tab row carries the links pill: the edges into error pages, and the stored count.
  const [read, { theme, zone }] = await Promise.all([readyAudit(id, 'into-errors'), sessionSeat()]);
  return (
    <>
      {theme ? <SeatTheme theme={theme} /> : null}
      <SegmentBody
        read={read}
        segment={segment}
        fullRender={segment === 'nojs' ? await nojsFullRender(read) : null}
        zone={zone}
      />
    </>
  );
}

/**
 * The fix page's view, and its support link with the fix's ids (CC-33 D5); null when the id names
 * no fix this check's site had by this check. `developer` is the form that emails the fix: on an
 * open fix of a kept audit, whose reader `readableCheck` has found to be a member, and only with a
 * packet, since the mail is the packet.
 */
/**
 * S-10: how many developer tickets a Free keeping account has sent so far, so the fix page's
 * TicketCard shows the Free 3-ticket counter and hides the send form once spent. Only runs on a
 * kept Free check whose reader `readableCheck` has already proven a member; an unkept or paid check
 * opens no service-role client. A read that fails never fails the page (the route still enforces the
 * limit).
 */
export async function freeTicketsUsed(read: ReadyCheck): Promise<number | null> {
  if (!read.kept || read.plan !== 'free') return null;
  const check = findCheck(read.dataset, read.checkId);
  const accountId = read.dataset.sites.find((s) => s.id === check.site_id)?.account_id ?? null;
  if (accountId === null) return null;
  try {
    return await supabaseFixesStore(supabaseAdmin()).ticketsSent(accountId);
  } catch {
    return null;
  }
}

function ticketOf(
  read: ReadyCheck,
  fixId: string,
  fixType: string,
  title: string,
  isKept: boolean,
  canEmail: boolean,
  ticketsUsed: number | null,
): FixTicketView | null {
  // Whole, since a copied ticket is read away from the page. Only a kept audit's fix is retested.
  const retestHref = isKept
    ? siteUrl(`${auditHrefs(read.checkId).fix(fixId)}#${RETEST_ANCHOR}`)
    : null;
  const data = fixTicket(read.dataset, read.checkId, fixId, retestHref);
  if (!data) return null;
  const cap = TICKETS_PER_ACCOUNT[read.plan];
  let send: ReturnType<typeof emailDeveloperAction> | null = null;
  let remaining: string | null = null;
  if (canEmail) {
    if (cap !== null && ticketsUsed !== null) {
      const left = Math.max(0, cap - ticketsUsed);
      remaining = TICKET_COPY.remaining(left, cap);
      send =
        left > 0 ? emailDeveloperAction(fixId, TICKET_COPY.actions.send, `about: ${title}`) : null;
    } else {
      send = emailDeveloperAction(fixId, TICKET_COPY.actions.send, `about: ${title}`);
    }
  }
  return {
    data,
    event: { finding_type: fixType, surface: 'result', plan: read.plan },
    send,
    href: null,
    remaining,
  };
}

export function fixOf(
  read: ReadyCheck,
  fixId: string,
  recheck: RecheckAfterMark | null = null,
  ticketsUsed: number | null = null,
  zone: string | null = null,
) {
  const fix = read.dataset.fixes.find((f) => f.id === fixId);
  if (!fix) return null;
  const check = findCheck(read.dataset, read.checkId);
  const site = read.dataset.sites.find((s) => s.id === check.site_id);
  const view = fixView(read.dataset, read.checkId, fixId, { ...viewOptions(read, zone), recheck });
  const isKept = view.frame.keptUntil === null;
  return {
    view,
    developer:
      view.kind === 'open' && view.packet !== null && isKept
        ? emailDeveloperAction(fixId, 'Email this fix to my developer', `about: ${view.head.title}`)
        : null,
    ticket:
      view.kind === 'open'
        ? ticketOf(
            read,
            fixId,
            fix.type,
            view.head.title,
            isKept,
            isKept && view.packet !== null,
            ticketsUsed,
          )
        : null,
    type: fix.type,
    free: isFreeFix(read.dataset, check, fix),
    support: supportMailto({
      topic: 'fix',
      path: auditHrefs(read.checkId).fix(fixId),
      accountId: site?.account_id,
      siteId: check.site_id,
      checkId: read.checkId,
      fixId,
      fixType: fix.type,
    }),
  };
}

/** The fix page's body for a fix `fixOf` found. */
export function FixBody({
  read,
  found,
  notice,
  proof,
}: {
  read: ReadyCheck;
  found: NonNullable<ReturnType<typeof fixOf>>;
  proof?: FixProofMount | null;
  /** What the email form did. Shown only with the form: anyone can type a notice into an address. */
  notice?: NoticeView | null;
}) {
  const page = auditPage(read.checkId, 'fix');
  return (
    <AuditPageProvider page={page}>
      <AuditEvent
        event="fix_opened"
        props={{ type: found.type, free: found.free, check_ref: page.checkRef }}
      />
      <FixScreen
        data={found.view}
        support={found.support}
        developer={found.developer}
        ticket={found.ticket}
        proof={proof}
        notice={found.developer || found.ticket?.send ? notice : null}
      />
    </AuditPageProvider>
  );
}

export async function FixPage({
  id,
  fixId,
  query = {},
}: {
  id: string;
  fixId: string;
  /** The page's search params, where a form that came back says what it did. */
  query?: Readonly<Record<string, string | string[] | undefined>>;
}) {
  // The fix page draws no link: it reads no edge. Of the site's fixes it reads its own and those it
  // names (load-fixes.ts).
  const [read, { theme, zone }] = await Promise.all([
    readyAudit(id, 'none', fixReadOf(fixId)),
    sessionSeat(),
  ]);
  // What happened after a mark is read from the site's re-check, which the check's own dataset ends
  // before (journey 6c). Only a kept audit's fix can be marked, so only it is read.
  const own = findCheck(read.dataset, read.checkId);
  const kept = read.dataset.sites.some((s) => s.id === own.site_id && s.account_id !== null);
  const [recheck, ticketsUsed] = await Promise.all([
    kept
      ? siteCheckRows(own.site_id).then((rows) =>
          recheckAfterMark(rows, read.dataset.fix_events, fixId),
        )
      : Promise.resolve(null),
    freeTicketsUsed(read),
  ]);
  const found = fixOf(read, fixId, recheck, ticketsUsed, zone);
  if (!found) notFound();
  // With no account zone to say a retry time in, the code alone.
  const notice = zone ? noticeLine(query, zone) : noticeLine({ notice: query.notice }, 'UTC');
  const proof = kept ? await proofMount(read, fixId, zone ?? undefined) : null;
  return (
    <>
      {theme ? <SeatTheme theme={theme} /> : null}
      <PageRefresh>
        <FixBody read={read} found={found} notice={notice} proof={proof} />
      </PageRefresh>
    </>
  );
}

/** The link map of a ready check in `scope`; the hubs scope draws the stored drawing. */
export function mapOf(read: ReadyCheck, scope: 'hubs' | 'all', zone: string | null = null) {
  return linkMapView(read.dataset, read.checkId, {
    ...viewOptions(read, zone),
    scope,
    drawing: read.map ?? undefined,
  });
}

/** The map page's body: the explorer, or a notice when the audit has no page to draw. */
export function MapBody({
  read,
  scope,
  zone = null,
}: {
  read: ReadyCheck;
  scope: 'hubs' | 'all';
  zone?: string | null;
}) {
  const data = mapOf(read, scope, zone);
  if (data.nodes.length === 0) {
    return (
      <AuditNotice
        domain={read.host}
        title={data.noneServed ? data.title : 'This audit has no page to draw'}
        lines={
          data.noneServed
            ? [data.caption]
            : [
                'The link map draws the pages a link path from the homepage reaches, and the orphan and JavaScript-only pages beside them. This audit holds none of those.',
              ]
        }
        action={{ label: 'Back to the result', href: auditHrefs(read.checkId).overview }}
      />
    );
  }
  return (
    <AuditPageProvider page={auditPage(read.checkId, 'map')}>
      <ExplorerScreen data={data} />
    </AuditPageProvider>
  );
}

export async function MapPage({ id, scope }: { id: string; scope: 'hubs' | 'all' }) {
  // The link map draws the graph: it reads every edge. It counts and links to fixes, and shows none.
  const [read, { theme, zone }] = await Promise.all([readyAudit(id, 'all', 'map'), sessionSeat()]);
  return (
    <>
      {theme ? <SeatTheme theme={theme} /> : null}
      <MapBody read={read} scope={scope} zone={zone} />
    </>
  );
}

/**
 * S-14: the fix proof card and the Retest offer of a kept audit's fix page. A read that fails leaves
 * the card out rather than failing the page; the retest route still enforces the plan.
 */
async function proofMount(
  read: ReadyCheck,
  fixId: string,
  zone?: string,
): Promise<FixProofMount | null> {
  try {
    const shown = findCheck(read.dataset, read.checkId);
    const fix = read.dataset.fixes.find((f) => f.id === fixId);
    if (!fix) return null;
    let earlier: PageResult[] | null = null;
    if (fix.first_seen_check_id !== read.checkId) {
      earlier = (await checkPageRows(fix.first_seen_check_id)).map(pageResultFromRow);
    }
    // A re-check that finished after this audit measured the pages in its own rows.
    const result = fixResultEvent(fix, read.dataset.fix_events, shown);
    const answer =
      result && cameAfter(result, shown)
        ? (await checkPageRows(result.check_id)).map(pageResultFromRow)
        : null;
    const tier = read.plan === 'free' ? 'free' : 'pro';
    const card = fixProofCard(read.dataset, shown, fixId, tier, earlier, answer, zone);
    const retest =
      read.kept && (card === null || card.outcome !== 'pending')
        ? {
            href: `/api/fixes/${fixId}/retest`,
            label: card === null ? FIX_PROOF_CARD_COPY.retest : FIX_PROOF_CARD_COPY.retestAgain,
            hint: FIX_PROOF_CARD_COPY.retestHint,
          }
        : null;
    if (card === null && retest === null) return null;
    // Retest is offered on a fix that is live or was re-checked; a locked fix is not.
    const locked = found(read, fixId);
    const preview =
      card === null && !locked ? fixProofPreview(read.dataset, shown, fixId, zone) : null;
    return { card, retest: locked ? null : retest, preview };
  } catch {
    return null;
  }
}

function found(read: ReadyCheck, fixId: string): boolean {
  const f = fixOf(read, fixId);
  return f?.view.kind === 'locked';
}
