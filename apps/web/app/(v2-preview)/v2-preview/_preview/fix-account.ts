/**
 * The signed-in fix page's previews (d1/research/v2-fix.html), one per screen, each a moment of the
 * bad-site fixture: Fix 0 open and Fix 4 behind the wall on Fri 30 Oct; Fix 2 re-checking at 20:03 UTC
 * and reopened at 20:10 on Wed 28 Oct; Fix 1 proven by its re-check; Fix 2's re-check unable to verify.
 */
import type { AccountDataset, Viewer } from '../../../../lib/v2/view/account';
import { viewAt } from '../../../../lib/v2/view/account';
import { fixAccountPage, type FixAccountPage } from '../../../../lib/v2/view/fix-account';
import { fixture } from '../../../../lib/v2/fixtures';
import { freeChangeViewer, freeProvenDataset, freeProvenViewer, PROVEN_FIX_ID } from './accounts';

const fixId = (n: number) => `f0000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
const at = (now: string): Viewer => ({ ...freeProvenViewer(), now });

/** Fix 2's re-check could not decide: its `reopened` read as `unable_to_verify`. */
export function fixNoAnswerDataset(): AccountDataset {
  const d = fixture('bad-site');
  return {
    ...d,
    fixes: d.fixes.map((f) =>
      f.id === fixId(2) ? { ...f, status: 'unable_to_verify', last_state: 'indeterminate' } : f,
    ),
    fix_events: d.fix_events.map((e) =>
      e.fix_id === fixId(2) && e.kind === 'reopened'
        ? { ...e, kind: 'unable_to_verify' as const }
        : e,
    ),
  };
}

const page = (d: AccountDataset, viewer: Viewer, id: string) =>
  fixAccountPage(viewAt(d, viewer), id, { role: 'owner' });

export const FIX_ACCOUNT_PREVIEWS = {
  open: () => page(fixture('bad-site'), freeChangeViewer(), fixId(0)),
  locked: () => page(fixture('bad-site'), freeChangeViewer(), fixId(4)),
  rechecking: () => page(fixture('bad-site'), at('2026-10-28T20:03:00Z'), fixId(2)),
  reopened: () => page(fixture('bad-site'), at('2026-10-28T20:10:00Z'), fixId(2)),
  proven: () => page(freeProvenDataset(), freeProvenViewer(), PROVEN_FIX_ID),
  'no-answer': () => page(fixNoAnswerDataset(), at('2026-10-28T20:10:00Z'), fixId(2)),
} satisfies Record<string, () => FixAccountPage>;

export type FixAccountPreview = keyof typeof FIX_ACCOUNT_PREVIEWS;
export const FIX_ACCOUNT_NAMES = Object.keys(FIX_ACCOUNT_PREVIEWS) as FixAccountPreview[];
