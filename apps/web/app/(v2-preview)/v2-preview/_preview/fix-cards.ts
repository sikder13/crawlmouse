/**
 * S-10 / S-14: the cards a kept fix page mounts, drawn on the real FixScreen from the bad-site
 * contract fixture, for the visual harness's fix-cards spec (tests/visual/fix-cards.spec.ts).
 * The live page builds the same props in `app/audit/[id]/_lib/ReadyPage.tsx` from a database read;
 * here they come from the fixture through the same view builders.
 *
 * - `open`: the Final-Fix preview's fix on Pro, as the one path from packet to proof preview (#515).
 * - `resolved`: nahltech.com's orphan fix at the scheduled check that verified it, on Pro.
 * - `reopened`: example-outfitter.com's template fix at the re-check that found it again.
 * - `found-again`: the same fix on the page of the audit that first found it, which finished before
 *   that re-check (issue #617).
 * - `locked`: the resolved fix on Free, on a site with a second proven fix verified before it, so
 *   Free's one proof per site is the other's.
 */
import type { Fix, FixEvent, FixtureDataset } from '@crawlmouse/types/v2';
import type { FixProofMount, FixTicketView } from '../../../../components/v2/screens/fix/FixScreen';
import { findCheck, fixture } from '../../../../lib/v2/fixtures';
import { TICKET_COPY } from '../../../../lib/v2/copy/ticket';
import { emailDeveloperAction } from '../../../../lib/v2/view/account-actions';
import { fixView, type FixPlan, type FixView } from '../../../../lib/v2/view/fix';
import { RETEST_ANCHOR } from '../../../../lib/v2/copy/fix-workspace';
import {
  FIX_PROOF_CARD_COPY,
  fixProofCard,
  fixProofPreview,
} from '../../../../lib/v2/view/fix-proof-card';
import { fixResultEvent } from '../../../../lib/v2/view/fix-result-event';
import { fixTicket } from '../../../../lib/v2/view/fix-ticket';
import { FIX_SOURCES, fixIdOf } from './fixes';

export const FIX_CARD_STATES = ['open', 'resolved', 'reopened', 'found-again', 'locked'] as const;
export type FixCardState = (typeof FIX_CARD_STATES)[number];

export interface FixCardsPreview {
  data: FixView;
  ticket: FixTicketView | null;
  proof: FixProofMount;
}

/**
 * The state a `?state=` value names; anything else is `resolved`, the page the registry lists and
 * the route shards check. `open` is asked for by name: its ticket card's `<code>` values still draw
 * in the legacy monospace face, which the safety net's font check refuses on a listed page, and changing the
 * card is outside this preview's scope.
 */
export function fixCardState(value: string | string[] | undefined): FixCardState {
  const v = Array.isArray(value) ? value[0] : value;
  return (FIX_CARD_STATES as readonly string[]).includes(v ?? '')
    ? (v as FixCardState)
    : 'resolved';
}

/** nahltech.com's orphan fix and the scheduled check whose re-check verified it. */
const RESOLVED = {
  fix: 'f0000000-0000-4000-8000-000000000014',
  check: 'c0000000-0000-4000-8000-00000000000c',
};
/** example-outfitter.com's client-rendered template fix, reopened by the re-check after its mark. */
const REOPENED = {
  fix: 'f0000000-0000-4000-8000-000000000002',
  check: 'c0000000-0000-4000-8000-000000000004',
};
/** The second proven fix the locked state adds to nahltech.com: not one the fixture holds. */
const OTHER_PROOF = 'f0000000-0000-4000-8000-0000000000aa';

const retestOffer = (fixId: string, again: boolean) => ({
  href: `/api/fixes/${fixId}/retest`,
  label: again ? FIX_PROOF_CARD_COPY.retestAgain : FIX_PROOF_CARD_COPY.retest,
  hint: FIX_PROOF_CARD_COPY.retestHint,
});

/**
 * The proof card of `fixId` at `checkId`, read as the live page reads it: the shown check's own
 * page rows as the later measurement, and the rows of the check that found the fix as the earlier.
 */
function proofCard(d: FixtureDataset, checkId: string, fixId: string, plan: 'free' | 'pro') {
  const shown = findCheck(d, checkId);
  const fix = d.fixes.find((f) => f.id === fixId);
  if (!fix) throw new Error(`the fixture has no fix ${fixId}`);
  const result = fixResultEvent(fix, d.fix_events, shown);
  const card = fixProofCard(
    { ...d, page_results: d.page_results.filter((p) => p.check_id === checkId) },
    shown,
    fixId,
    plan,
    d.page_results.filter((p) => p.check_id === fix.first_seen_check_id),
    d.page_results.filter((p) => p.check_id === result?.check_id),
  );
  if (!card) throw new Error(`${fixId} has no proof card at ${checkId}`);
  return card;
}

/** The bad-site fixture with a second fix on nahltech.com, verified at the site's first check. */
function withSecondProof(d: FixtureDataset): FixtureDataset {
  const resolved = d.fixes.find((f) => f.id === RESOLVED.fix)!;
  const first = findCheck(d, resolved.first_seen_check_id);
  const other: Fix = { ...resolved, id: OTHER_PROOF, number: resolved.number + 1 };
  const verified = {
    id: 'b0000000-0000-4000-8000-0000000000aa',
    fix_id: OTHER_PROOF,
    at: first.finished_at!,
    kind: 'verified',
    check_id: first.id,
  } as FixEvent;
  return { ...d, fixes: [...d.fixes, other], fix_events: [...d.fix_events, verified] };
}

function view(d: FixtureDataset, checkId: string, fixId: string, plan: FixPlan) {
  return fixView(d, checkId, fixId, { plan });
}

/** The Send to developer step on Pro, its Retest link opening this page's own Retest step. */
function ticketCard(
  d: FixtureDataset,
  checkId: string,
  fixId: string,
  title: string,
): FixTicketView {
  const fix = d.fixes.find((f) => f.id === fixId);
  const data = fixTicket(d, checkId, fixId, `#${RETEST_ANCHOR}`);
  if (!fix || !data) throw new Error(`${fixId} has no ticket`);
  return {
    data,
    event: { finding_type: fix.type, surface: 'result', plan: 'pro' },
    send: emailDeveloperAction(fixId, TICKET_COPY.actions.send, `about: ${title}`),
    href: null,
    remaining: null,
  };
}

export function fixCardsPreview(state: FixCardState): FixCardsPreview {
  const d = fixture('bad-site');
  switch (state) {
    case 'open': {
      const checkId = FIX_SOURCES['bad-site'].check;
      const fixId = fixIdOf('bad-site');
      const data = view(d, checkId, fixId, 'pro');
      return {
        data,
        ticket: ticketCard(d, checkId, fixId, data.head.title),
        proof: {
          card: null,
          retest: retestOffer(fixId, false),
          preview: fixProofPreview(d, findCheck(d, checkId), fixId),
        },
      };
    }
    case 'resolved':
      return {
        data: view(d, RESOLVED.check, RESOLVED.fix, 'pro'),
        ticket: null,
        proof: {
          card: proofCard(d, RESOLVED.check, RESOLVED.fix, 'pro'),
          retest: retestOffer(RESOLVED.fix, true),
        },
      };
    case 'reopened':
    case 'found-again': {
      const checkId =
        state === 'reopened'
          ? REOPENED.check
          : d.fixes.find((f) => f.id === REOPENED.fix)!.first_seen_check_id;
      const data = view(d, checkId, REOPENED.fix, 'pro');
      return {
        data,
        ticket: ticketCard(d, checkId, REOPENED.fix, data.head.title),
        proof: {
          card: proofCard(d, checkId, REOPENED.fix, 'pro'),
          retest: retestOffer(REOPENED.fix, true),
        },
      };
    }
    case 'locked': {
      const two = withSecondProof(d);
      return {
        data: view(two, RESOLVED.check, RESOLVED.fix, 'free'),
        ticket: null,
        proof: { card: proofCard(two, RESOLVED.check, RESOLVED.fix, 'free'), retest: null },
      };
    }
  }
}
