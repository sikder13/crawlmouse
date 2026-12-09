/**
 * The Pro Reports page (d1/research/v2-reports.html). It composes the live page's view
 * (`reportsView`), so the rules for who may download, share or withdraw a file stay in one place,
 * and adds what the design adds.
 */
import { instant, type Check } from '@crawlmouse/types/v2';
import { PRO_REPORTS_COPY as COPY } from '../copy/reports-pro';
import { dayDate } from '../format';
import { viewAt, type AccountDataset, type AccountView, type Viewer } from './account';
import { seoOf, zoneOf } from './checks';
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

export function proReportsProofs(d: AccountDataset, viewer: Viewer): ProofCardView[] {
  return proofCards(viewAt(d, viewer));
}
