/**
 * What the overview, the link map and a fix page read of a site's fixes (issue #584). `loadCheck`
 * reads each fix of the site whole, packet included, and the events of each, which on a site with
 * thousands of fixes is most of a page's time. A page shows less than that:
 *
 * - `overview`: the fixes live at the check, which its table lists or adds up, without their packets;
 *   the packet of the one its first card recommends (`recommendedFix`), none when it recommends no
 *   fix; and the fixes the check resolved, which its "What changed" door links to.
 * - `map`: an index of the live fixes (`INDEX_COLUMNS`), which it counts and links pages to.
 * - `fix:<id>`: that fix whole and its events, the fix after it, the fixes that share its title, and
 *   the index, for "Fix 2 · 2 of 14". A resolved fix's page also reads what the site had proven.
 * - `all`: `loadCheck`'s own read, for every other reader.
 *
 * Which fixes were live at the check comes from the fix rows as they stand now: a fix has no rank
 * exactly when it is resolved (the `fix_rank` rule). Only a check that finished after this one can
 * have moved a fix since, so only the fixes such a check resolved or reopened have their events read;
 * for the site's latest check that is none. `load-fixes.test.ts` holds each page's view equal to the
 * one built from every fix and event, over every check of every fixture.
 */
import {
  instant,
  WithheldReasonSchema,
  type Change,
  type Check,
  type Fix,
  type FixEvent,
} from '@crawlmouse/types/v2';
import { eventsOfFixes, FIX_COLUMNS, packetedFixIds } from '../account/fix-rows';
import { fixesAsOf, supportedFixes } from '../dataset-lookups';
import { recommendedFix, triageOf } from '../view/result';
import { fixEventFromRow, fixFromRow } from './rows';
import type { CheckReader } from './types';

/** Which of a site's fixes a page reads. A string, so React's cache tells two reads apart by it. */
export type FixRead = 'all' | 'overview' | 'map' | `fix:${string}`;

/** The read of the page of fix `fixId`. */
export const fixReadOf = (fixId: string): `fix:${string}` => `fix:${fixId}`;

type Row = Record<string, unknown>;

/** The columns that place a fix among the site's others, and say which pages and crawlers it is about. */
export const INDEX_COLUMNS = [
  'id',
  'site_id',
  'fingerprint',
  'number',
  'rank',
  'status',
  'section',
  'template_key',
  'crawler_uas',
  'first_seen_check_id',
  // What tells whether a refused audit's pages support the fix (dataset-lookups.ts `supportedFixes`).
  'last_measured_check_id',
  'last_state',
  'affected_pages',
] as const satisfies readonly (keyof Fix)[];

/** What an indexed fix holds in the columns that were not read. No page shows these. */
const NOT_READ = {
  type: 'orphan_pages',
  title: '(not read)',
  detail: null,
  recommendation_class: 'best_practice',
  confidence: 'inconclusive',
  effect: {
    technical_seo: 0,
    technical_seo_pending_on: [],
    ai_readability: 0,
    ai_readability_pending_on: [],
    absorbed_by: null,
    estimate: true,
  },
  effort: null,
  before_after: [],
  packet: null,
  gone: null,
} satisfies Omit<Fix, (typeof INDEX_COLUMNS)[number]>;

const indexed = (row: Row): Fix => fixFromRow({ ...NOT_READ, ...row });
const unpacked = (row: Row): Fix => fixFromRow({ ...row, packet: null });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REASONS: readonly string[] = WithheldReasonSchema.options;

/** The fixes `fixes` wait on that `held` does not hold, by fingerprint: a page names them by number. */
const awaited = (fixes: readonly Fix[], held: ReadonlyMap<string, Fix>): string[] => {
  const known = new Set([...held.values()].map((f) => f.fingerprint));
  return [
    ...new Set(
      fixes
        .flatMap((f) => f.effect.ai_readability_pending_on)
        .filter((p) => !REASONS.includes(p) && !known.has(p)),
    ),
  ];
};

export interface ShownFixes {
  fixes: Fix[];
  events: FixEvent[];
  /** The ids of the site's fixes that have a packet, where the packets themselves were not read. */
  packeted?: ReadonlySet<string>;
}

/**
 * The fixes and events `need`'s page shows of `check`. `siteChecks` are the site's checks and
 * `changes` the check's own; both are being read beside this.
 */
export async function shownFixes(
  read: CheckReader,
  need: Exclude<FixRead, 'all'>,
  check: Check,
  siteChecks: Promise<readonly Check[]>,
  changes: Promise<readonly Change[]>,
): Promise<ShownFixes> {
  const site = check.site_id;
  const end = instant(check.finished_at!);
  const overview = need === 'overview';
  const fixId = need.startsWith('fix:') ? need.slice('fix:'.length) : null;
  const columns = overview ? FIX_COLUMNS : INDEX_COLUMNS;
  const listed = overview ? unpacked : indexed;

  const byId = async (ids: readonly string[], cols: readonly string[]) =>
    ids.length
      ? read.rows('site_fixes', 'id', ids, {
          where: { site_id: site },
          columns: cols,
          limit: ids.length,
        })
      : [];
  const byFingerprint = async (fingerprints: readonly string[]) =>
    fingerprints.length
      ? read.rows('site_fixes', 'fingerprint', fingerprints, {
          where: { site_id: site },
          columns: FIX_COLUMNS,
        })
      : [];

  /** What the checks that finished after this one moved: fixes resolved now, and fixes reopened. */
  const movedSince = async () => {
    const later = (await siteChecks)
      .filter((c) => c.id !== check.id && (c.finished_at === null || instant(c.finished_at) > end))
      .map((c) => c.id);
    if (!later.length) return { resolved: [] as Row[], reopened: [] as Row[] };
    const [resolved, reopened] = await Promise.all([
      read.rows('site_fixes', 'last_measured_check_id', later, {
        where: { site_id: site, status: 'verified_resolved' },
        columns,
      }),
      read.rows('fix_events', 'check_id', later, { where: { kind: 'reopened' } }),
    ]);
    return { resolved, reopened };
  };

  const [live, moved, packeted, ownRows, checks] = await Promise.all([
    read.rows('site_fixes', 'site_id', [site], { columns, notNull: 'rank' }),
    movedSince(),
    overview ? packetedFixIds(read, [site]) : undefined,
    fixId !== null && UUID.test(fixId)
      ? read.rows('site_fixes', 'id', [fixId], { where: { site_id: site }, limit: 1 })
      : [],
    siteChecks,
  ]);

  const history = checks.filter((c) => instant(c.queued_at) <= instant(check.queued_at));
  const seenBy = new Set(history.map((c) => c.id));
  const fixes = new Map<string, Fix>();
  /** Holds each fix first seen by this check or one before it; a fix already held stays as it is. */
  const hold = (fs: readonly Fix[]) => {
    for (const f of fs)
      if (seenBy.has(f.first_seen_check_id) && !fixes.has(f.id)) fixes.set(f.id, f);
  };
  const events = new Map<string, FixEvent>();
  const holdEvents = async (ids: Iterable<string>) => {
    const read_ = await eventsOfFixes(
      read,
      [...new Set(ids)].map((id) => ({ id })),
    );
    for (const e of read_) events.set(e.id, e);
  };
  /**
   * Holds fixes a page names beside the live ones. A resolved one without its events reads as live.
   * `known` are the events of the fixes `asked` names, already read.
   */
  const holdNamed = async (
    fs: readonly Fix[],
    asked: readonly string[] = [],
    known: readonly FixEvent[] = [],
  ) => {
    hold(fs);
    const resolved = new Set(fs.filter((f) => f.status === 'verified_resolved').map((f) => f.id));
    for (const e of known) if (resolved.has(e.fix_id)) events.set(e.id, e);
    for (const id of asked) resolved.delete(id);
    await holdEvents(resolved);
  };

  hold(ownRows.map(fixFromRow));
  hold([...live, ...moved.resolved].map(listed));
  await holdEvents([
    ...ownRows.map((r) => String(r.id)),
    ...moved.resolved.map((r) => String(r.id)),
    ...moved.reopened.map((r) => String(r.fix_id)),
  ]);
  const asOf = fixesAsOf(
    { checks: history, fixes: [...fixes.values()], fix_events: [...events.values()] },
    check,
  );
  // A refused audit lists only the fixes its pages support (S-610). An older record is known to be
  // refused only from its batches, which load-for.ts reads after this, so where the site stopped the
  // crawl both lists are read for.
  const lists = check.coverage?.stopped?.site_stopped
    ? [asOf, supportedFixes(check, asOf)]
    : [asOf];
  const done = (): ShownFixes => ({
    fixes: [...fixes.values()],
    events: [...events.values()].filter((e) => fixes.has(e.fix_id)),
    ...(packeted && { packeted }),
  });

  if (overview) {
    // The fix each list's card recommends. The fixes waited on are read beside its packet, not before
    // it: they only name a wait (`effectHeadline`), and never change which fix is recommended.
    const held = [...fixes.values()];
    const leads = new Map(
      lists.flatMap((l) => {
        const lead = recommendedFix(triageOf(check, l, { packeted }), held);
        return lead ? [[lead.fix.id, lead.fix] as const] : [];
      }),
    );
    const resolvedHere = (await changes).flatMap((c) =>
      c.kind === 'resolved' && c.fix_id !== null && !fixes.has(c.fix_id) ? [c.fix_id] : [],
    );
    // The events of the fixes the check resolved are read beside those fixes, not after them.
    const [packets, resolved, resolvedEvents, waitedOn] = await Promise.all([
      byId([...leads.keys()], ['id', 'packet']),
      byId(resolvedHere, FIX_COLUMNS),
      eventsOfFixes(
        read,
        [...new Set(resolvedHere)].map((id) => ({ id })),
      ),
      byFingerprint(awaited(asOf, fixes)),
    ]);
    for (const { id, packet } of packets) {
      const lead = leads.get(String(id));
      if (lead) fixes.set(lead.id, fixFromRow({ ...lead, packet }));
    }
    await holdNamed([...resolved, ...waitedOn].map(unpacked), resolvedHere, resolvedEvents);
    return done();
  }

  const own = fixId === null ? undefined : fixes.get(fixId);
  if (!own) return done();
  const at = asOf.findIndex((f) => f.id === own.id);
  const nextIds = [
    ...new Set(
      lists.flatMap((l) => {
        const i = l.findIndex((f) => f.id === own.id);
        const following = i < 0 ? undefined : l[i + 1];
        return following ? [following.id] : [];
      }),
    ),
  ];
  const [nextRows, sameTitle, proven] = await Promise.all([
    byId(nextIds, FIX_COLUMNS),
    // Only a template's fix is told apart from another of its title (fix-title.ts).
    own.template_key === null
      ? []
      : read.rows('site_fixes', 'site_id', [site], {
          where: { title: own.title },
          columns: FIX_COLUMNS,
        }),
    // A resolved fix's page counts the site's proven fixes (fix-proof-link.ts `provenAt`), and so does
    // the page of an earlier check, whose proof card shows the later result.
    at < 0 || own.status === 'verified_resolved'
      ? Promise.all(
          ['verified', 'reopened'].map((kind) =>
            read.rows(
              'fix_events',
              'check_id',
              checks.map((c) => c.id),
              { where: { kind } },
            ),
          ),
        )
      : [],
  ]);
  // A whole row takes the place of the same fix's index row; the page's own fix keeps its packet.
  const whole = [...nextRows, ...sameTitle].map(unpacked).filter((f) => f.id !== own.id);
  for (const f of whole) fixes.delete(f.id);
  hold(whole);
  for (const e of proven.flat().map(fixEventFromRow)) events.set(e.id, e);
  const shown = [own, ...nextIds.map((id) => fixes.get(id)!)];
  const [provenRows, waitedOn] = await Promise.all([
    byId(
      [...new Set(proven.flat().map((e) => String(e.fix_id)))].filter((id) => !fixes.has(id)),
      INDEX_COLUMNS,
    ),
    byFingerprint(awaited(shown, fixes)),
  ]);
  // The proven fixes' events are the ones just read; the others named may be resolved ones too.
  hold(provenRows.map(indexed));
  await holdNamed([...whole, ...waitedOn.map(unpacked)]);
  return done();
}
