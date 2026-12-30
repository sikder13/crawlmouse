/**
 * The Pro Reports page (d1/research/v2-reports.html). It composes the live page's view
 * (`reportsView`), so the rules for who may download, share or withdraw a file stay in one place,
 * and adds what the design adds.
 */
import { instant, type Check } from '@crawlmouse/types/v2';
import { PRO_REPORTS_COPY as COPY } from '../copy/reports-pro';
import { fixesAsOf } from '../dataset-lookups';
import { hourMinuteZoned, weekdayLong } from '../format';
import { checkMeta, longDate, provenHeadline, trialDay, type HeadlineView } from './dashboard-pro';
import { PRO_DASHBOARD_COPY as DASH_COPY } from '../copy/dashboard-pro';
import { TRIAL_DAYS } from '../copy/account';
import {
  fileSize,
  reportsView,
  SHARE_LINK_DAYS,
  type ReportsSide,
  type ReportsView,
} from './reports';
import { dayDate } from '../format';
import {
  primarySites,
  viewAt,
  type AccountDataset,
  type AccountView,
  type Viewer,
} from './account';
import { aiOf, gradeText, seoOf, zoneOf } from './checks';
import { action } from './account-actions';
import { proofHref, standingProof } from './fix-proof-link';

export interface ProofCardView {
  key: string;
  heading: string;
  line: string;
  href: string;
  before: { label: string; value: string } | null;
  after: { label: string; value: string };
}

const DAY_MS = 86_400_000;
const fixName = (n: number) => `Fix ${String(n).padStart(2, '0')}`;

/** Every fix whose standing verification holds now, newest proof first. */
export function proofCards(v: AccountView): ProofCardView[] {
  const zone = zoneOf(v);
  const check = (id: string | null): Check | undefined =>
    id === null ? undefined : v.d.checks.find((c) => c.id === id);
  return v.d.fixes
    .map((fix) => ({ fix, proof: standingProof(v.d, fix.id, v.now) }))
    .filter((x): x is { fix: typeof x.fix; proof: NonNullable<typeof x.proof> } => x.proof !== null)
    .sort((a, b) => instant(b.proof.at) - instant(a.proof.at) || a.fix.id.localeCompare(b.fix.id))
    .flatMap(({ fix, proof }) => {
      const after = check(proof.checkId);
      const site = v.d.sites.find((s) => s.id === fix.site_id);
      if (!after?.finished_at || !site) return [];
      const before = check(after.previous_check_id);
      const marked = v.d.fix_events
        .filter(
          (e) =>
            e.fix_id === fix.id && e.kind === 'marked_done' && instant(e.at) <= instant(proof.at),
        )
        .at(-1);
      const by =
        after.trigger === 'scheduled'
          ? COPY.proofs.by[site.schedule?.cadence ?? 'weekly']
          : (COPY.proofs.by[after.trigger as keyof typeof COPY.proofs.by] ?? COPY.proofs.by.manual);
      const cell = (c: Check) => {
        const g = seoOf(c);
        return g ? `${COPY.proofs.grade} ${g.letter} ${g.score}` : null;
      };
      const beforeValue = before?.finished_at ? cell(before) : null;
      const afterValue = cell(after);
      return [
        {
          key: fix.id,
          heading: COPY.proofs.heading(fixName(fix.number), site.host, fix.title),
          line: COPY.proofs.line(
            marked ? dayDate(marked.at, zone) : null,
            by,
            dayDate(after.finished_at, zone),
          ),
          href: proofHref(proof),
          before:
            before?.finished_at && beforeValue
              ? { label: COPY.proofs.before(dayDate(before.finished_at, zone)), value: beforeValue }
              : null,
          after: {
            label: COPY.proofs.after(dayDate(after.finished_at, zone)),
            value: afterValue ?? '',
          },
        },
      ];
    });
}

export interface PublicLinkView {
  key: string;
  url: string;
  href: string;
  line: string;
}

/** Each site's public audit link, the newest per site, in the order the sites were added. */
export function publicLinks(v: AccountView): PublicLinkView[] {
  const zone = zoneOf(v);
  // viewAt keeps only reports made by now.
  const sites = [...v.d.sites].sort(
    (a, b) => instant(a.created_at) - instant(b.created_at) || a.id.localeCompare(b.id),
  );
  return sites.flatMap((site) => {
    const link = v.d.reports
      .filter((r) => r.site_id === site.id && r.kind === 'public_link' && r.public_slug !== null)
      .sort((a, b) => instant(b.created_at) - instant(a.created_at))[0];
    if (!link) return [];
    const covered = v.d.checks.find((c) => c.id === link.covers_check_ids[0]);
    const covers = !covered?.finished_at
      ? null
      : covered.trigger === 'first_audit'
        ? COPY.publicLinks.firstAudit
        : COPY.publicLinks.checkOf(dayDate(covered.finished_at, zone));
    return [
      {
        key: link.id,
        url: COPY.publicLinks.url(link.public_slug!),
        href: action('publicReport', COPY.publicLinks.open, { slug: link.public_slug! }).href,
        line: [site.host, covers, COPY.publicLinks.made(dayDate(link.created_at, zone))]
          .filter(Boolean)
          .join(' · '),
      },
    ];
  });
}

export function proReportsPublicLinks(d: AccountDataset, viewer: Viewer): PublicLinkView[] {
  return publicLinks(viewAt(d, viewer));
}

export interface ReportsHeadlineView extends Omit<HeadlineView, 'situation'> {
  /** The frame name in v2-reports.html. */
  situation: 'made' | 'proof' | 'empty';
}

/**
 * A PDF made in the past day: what it covers, from its check, and its own Download, taken from
 * the made row so the row's rules (file state, role) decide whether there is one.
 */
function madeHeadline(v: AccountView, page: ReportsView): ReportsHeadlineView | null {
  const zone = zoneOf(v);
  const t = instant(v.now);
  const pdf = v.d.reports
    .filter(
      (r) => r.kind === 'audit_pdf' && r.status === 'ready' && t - instant(r.created_at) < DAY_MS,
    )
    .sort((a, b) => instant(b.created_at) - instant(a.created_at))[0];
  const check = pdf && v.d.checks.find((c) => c.id === pdf.covers_check_ids.at(-1));
  const site = pdf && v.d.sites.find((s) => s.id === pdf.site_id);
  if (!pdf || !check?.finished_at || !site) return null;
  const row = page.made.rows.find((r) => r.key === pdf.id);
  const download = row?.actions.find((a) => a.method === 'get');
  const cadence = site.schedule?.cadence;
  const seo = seoOf(check);
  const ai = aiOf(check);
  const open = fixesAsOf(v.d, check).filter((f) => f.status !== 'verified_resolved').length;
  return {
    situation: 'made',
    meta: `${longDate(pdf.created_at, zone)} · ${hourMinuteZoned(pdf.created_at, zone)}`,
    title: COPY.headline.pdfReady(weekdayLong(check.finished_at, zone)),
    lead: [
      pdf.made_by === 'scheduled_check' && cadence
        ? COPY.headline.madeByCheck(COPY.headline.cadence[cadence], site.host)
        : COPY.headline.madeByYou(site.host),
      COPY.headline.downloadOrLink(SHARE_LINK_DAYS),
    ].join(' '),
    actions: download ? [{ label: download.label, href: download.href, primary: true }] : [],
    evidence: {
      title: COPY.headline.inThisPdf,
      rows: [
        ...(seo
          ? [{ label: 'Technical SEO', value: `${seo.letter} ${seo.score}`, note: null }]
          : []),
        ...(ai ? [{ label: 'AI readability', value: gradeText(ai), note: null }] : []),
        { label: COPY.headline.openFixes, value: String(open), note: COPY.headline.eachWithSteps },
        ...(pdf.byte_count !== null
          ? [{ label: COPY.headline.size, value: fileSize(pdf.byte_count), note: null }]
          : []),
      ],
    },
  };
}

/** A fix proven in the past week: the dashboard's own proven card, its time naming the zone. */
function proofHeadline(v: AccountView): ReportsHeadlineView | null {
  const t = instant(v.now);
  for (const fix of v.d.fixes) {
    const proof = standingProof(v.d, fix.id, v.now);
    if (!proof || t - instant(proof.at) >= 7 * DAY_MS) continue;
    const change = v.d.changes.find(
      (c) => c.kind === 'resolved' && c.fix_id === fix.id && c.check_id === proof.checkId,
    );
    const check = v.d.checks.find((c) => c.id === proof.checkId);
    if (change && check)
      return {
        ...provenHeadline(v, change, fix),
        situation: 'proof',
        meta: checkMeta(v, check, hourMinuteZoned),
      };
  }
  return null;
}

/** No site yet: what a site's checks make, and the way to add one (the dashboard's add-site card). */
function emptyHeadline(v: AccountView): ReportsHeadlineView | null {
  if (primarySites(v).length > 0) return null;
  const zone = zoneOf(v);
  const trial = v.account.state === 'pro_trial' && v.account.trial_ends_at;
  return {
    situation: 'empty',
    meta: trial
      ? `${longDate(v.now, zone)} · ${DASH_COPY.headline.trialDay(trialDay(v), TRIAL_DAYS)}`
      : longDate(v.now, zone),
    title: COPY.headline.none,
    lead: COPY.headline.noneLead,
    actions: [{ label: COPY.headline.addSite, href: '/dashboard#add-site', primary: true }],
    evidence: {
      title: COPY.headline.canMake,
      rows: COPY.headline.kinds.map((k) => ({ label: k.label, value: k.value, note: null })),
    },
  };
}

export interface ProReportsView extends ReportsView {
  headline: ReportsHeadlineView | null;
  proofs: ProofCardView[];
  publicLinks: PublicLinkView[];
}

/** The live page's view, with what the Pro design adds. */
export function proReportsView(
  d: AccountDataset,
  viewer: Viewer,
  query: { site?: string },
  base: string,
  side: ReportsSide = {},
): ProReportsView {
  const page = reportsView(d, viewer, query, base, side);
  const v = viewAt(d, viewer);
  return {
    ...page,
    headline: emptyHeadline(v) ?? madeHeadline(v, page) ?? proofHeadline(v),
    proofs: proofCards(v),
    publicLinks: publicLinks(v),
  };
}

export function proReportsProofs(d: AccountDataset, viewer: Viewer): ProofCardView[] {
  return proofCards(viewAt(d, viewer));
}
