import { TrackView } from '@/components/analytics/TrackView';
import type { UpgradeTrigger } from '@/components/analytics/funnel-props';
import { UpgradeLink } from './UpgradeLink';

/** Reusable inline paywall card (honest cutoff). `returnTo` (an /audit/<id>) lands the user back on
 *  the cure after they upgrade. Used after the locked cures, CSV, page-cap, badge. `trigger` is what
 *  it offers to open, sent with `upgrade_prompt_shown` when it is drawn and `upgrade_clicked` (A-2). */
export function UpgradeCard({
  headline,
  sub,
  returnTo,
  trigger,
}: {
  headline: string;
  sub?: string;
  returnTo?: string;
  trigger: UpgradeTrigger;
}) {
  return (
    <div className="rounded-2xl border-[1.5px] border-dashed border-peach bg-peach/5 p-5 text-center">
      <TrackView
        event="upgrade_prompt_shown"
        props={{ trigger, surface: 'audit_card', plan: 'free' }}
      />
      <p className="font-display font-semibold text-ink">🐭 {headline}</p>
      {sub && <p className="mt-1 text-sm text-ink/70">{sub}</p>}
      <div className="mt-3 inline-block">
        <UpgradeLink returnTo={returnTo} trigger={trigger} surface="audit_card" />
      </div>
    </div>
  );
}
