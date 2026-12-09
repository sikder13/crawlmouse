'use client';

import { useState, type FormEvent } from 'react';
import type { ActionView } from '../../../../lib/v2/view/account-actions';
import { useLive } from '../account/LiveActions';
import styles from './SiteScreen.module.css';

/**
 * One alert rule's on/off switch. It is named by the rule's own row text (DESIGN-LOCK §7.6) and
 * posts the new state to the alert-rules route. Under `LiveActions` the form submits as it does
 * without JavaScript, and the route sends the site page back with the saved state (or `?notice=`);
 * a preview stops the submit and the switch still flips. As in `Switch`, the flip waits for a later
 * task: flipped in the click handler, the field would hold the old state when the form is read.
 */
export function AlertSwitch({
  on,
  label,
  action,
}: {
  on: boolean;
  label: string;
  action: ActionView;
}) {
  const [checked, setChecked] = useState(on);
  const live = useLive();
  return (
    <form
      method="post"
      action={action.href}
      className={styles.switchForm}
      onSubmit={live ? undefined : (e: FormEvent) => e.preventDefault()}
    >
      {Object.entries(action.fields).map(([name, value]) => (
        <input
          key={name}
          type="hidden"
          name={name}
          value={name === 'enabled' ? String(!checked) : value}
        />
      ))}
      <button
        type="submit"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        className={styles.switch}
        onClick={() => setTimeout(() => setChecked((c) => !c), 0)}
      >
        <i />
      </button>
    </form>
  );
}
