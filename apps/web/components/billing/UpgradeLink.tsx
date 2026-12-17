'use client';

import Link from 'next/link';
import { track } from '@/lib/analytics';
import { buttonClasses } from '@/components/ui/Button';
import {
  upgradeClickProps,
  type UpgradeSurface,
  type UpgradeTrigger,
} from '@/components/analytics/funnel-props';
import { stashReturnTo } from './post-upgrade-return';
import { PRO_MONTHLY, usd } from '@/lib/billing/prices';

// The upgrade CTA. Uses a plain <Link> (SSR-safe, no router context needed) + an onClick that stashes
// the return target (so the just-paid user lands back on the cure) and fires the upgrade_clicked
// spine event. `returnTo` is optional — generic paywalls just go to /pricing.
//
// A-2: the event carries `trigger`, `surface` and `return_to`, the page to come back to with its id
// written `~` (`/audit/~`), or the page the click was on when there is none. The return target
// itself, id and all, stays in this browser's storage.
export function UpgradeLink({
  returnTo,
  trigger,
  surface,
  label = `Unlock Pro · ${usd(PRO_MONTHLY)} →`,
}: {
  returnTo?: string;
  trigger: UpgradeTrigger;
  surface: UpgradeSurface;
  label?: string;
}) {
  function onClick() {
    if (returnTo) stashReturnTo(returnTo);
    track(
      'upgrade_clicked',
      upgradeClickProps(trigger, surface, returnTo ?? window.location.pathname),
      { instant: true },
    );
  }
  return (
    <Link
      href={{ pathname: '/pricing' }}
      onClick={onClick}
      className={buttonClasses({ variant: 'primary', size: 'sm' })}
    >
      {label}
    </Link>
  );
}
