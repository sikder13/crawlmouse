'use client';

import { useState } from 'react';
import { REPORT_ACTIONS_COPY } from '../../../../lib/v2/copy/report-actions';
import type { UpgradeSurface, UpgradeTrigger } from '../../../analytics/funnel-props';
import { Button, type ButtonVariant } from '../../Button';
import { Dialog } from '../../Dialog';
import { UpgradeButton, UpgradePromptShown } from './AuditPage';

const COPY = REPORT_ACTIONS_COPY.upgrade;

/**
 * An export the reader's plan does not include: pressing it opens a prompt that says which plan has
 * it, with the way there (`href`: the keep bar on an unkept audit, else the plan page).
 */
export function LockedExport({
  label,
  href,
  trigger,
  surface,
  variant = 'quiet',
}: {
  label: string;
  href: string;
  trigger: UpgradeTrigger;
  surface: UpgradeSurface;
  variant?: ButtonVariant;
}) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return (
    <>
      <Button variant={variant} size="sm" onClick={() => setOpen(true)}>
        {label}
      </Button>
      {open ? (
        <Dialog title={COPY.title} onClose={close}>
          <UpgradePromptShown trigger={trigger} surface={surface} plan="free" />
          <p>{COPY.body}</p>
          <div>
            {/* The keep bar is on this page, behind the prompt: following the link closes it. */}
            <UpgradeButton href={href} trigger={trigger} surface={surface} onFollow={close}>
              {href.startsWith('#') ? COPY.keep : COPY.plan}
            </UpgradeButton>
          </div>
        </Dialog>
      ) : null}
    </>
  );
}
