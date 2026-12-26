'use client';

import { useRouter } from 'next/navigation';
import { useId, useState, type FormEvent } from 'react';
import { SITE_COPY } from '../../../../lib/v2/copy/site';
import type { ActionView } from '../../../../lib/v2/view/account-actions';
import { Button } from '../../Button';
import { StatusPill } from '../../StatusPill';
import { VisuallyHidden } from '../../VisuallyHidden';
import { ActionControl, Inputs } from '../account/ActionControl';
import { useLive } from '../account/LiveActions';
import styles from './SiteScreen.module.css';

const COPY = SITE_COPY.save;

export interface SettingFormProps {
  action: ActionView;
  /** The setting's own name, read after "Save" by a screen reader. */
  name: string;
  /** What each refusal code of the route says, from the notices' own lines. */
  refusals: Readonly<Record<string, string>>;
}

/**
 * One site setting's fields (issue #518). On a live page Save sends them with fetch, so the reader
 * keeps their place: the outcome is said beside the field, and the page's values are read again
 * without a navigation. Before script runs the form posts, and the route sends the reader back with
 * a notice. A preview draws the control as the locked page has it.
 */
export function SettingForm(props: SettingFormProps) {
  return useLive() ? (
    <LiveSettingForm {...props} />
  ) : (
    <ActionControl action={props.action} variant="quiet" />
  );
}

type Outcome = { kind: 'idle' | 'saving' | 'saved' } | { kind: 'refused'; text: string };

function LiveSettingForm({ action, name, refusals }: SettingFormProps) {
  const router = useRouter();
  const id = useId();
  const [outcome, setOutcome] = useState<Outcome>({ kind: 'idle' });
  const refused = outcome.kind === 'refused';
  const saving = outcome.kind === 'saving';

  const save = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (saving) return;
    const { _method, ...fields } = Object.fromEntries(new FormData(e.currentTarget));
    setOutcome({ kind: 'saving' });
    try {
      const res = await fetch(action.href, {
        method: String(_method),
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(fields),
      });
      if (res.ok) {
        setOutcome({ kind: 'saved' });
        router.refresh();
        return;
      }
      const body = (await res.json().catch(() => null)) as { code?: unknown } | null;
      const code = String(body?.code);
      setOutcome({
        kind: 'refused',
        text: Object.hasOwn(refusals, code) ? refusals[code]! : COPY.failed,
      });
    } catch {
      setOutcome({ kind: 'refused', text: COPY.failed });
    }
  };

  return (
    <div>
      <form
        method="post"
        action={action.href}
        className={styles.settingForm}
        onSubmit={save}
        // An outcome is about what was sent: a new value clears it.
        onChange={() => {
          if (!saving) setOutcome({ kind: 'idle' });
        }}
      >
        {Object.entries(action.fields).map(([n, value]) => (
          <input key={n} type="hidden" name={n} value={value} />
        ))}
        <Inputs
          inputs={action.inputs ?? []}
          prefix={id}
          invalid={refused}
          describedBy={refused ? `${id}-refused` : undefined}
        />
        <Button type="submit" variant="quiet" size="sm" busy={saving}>
          {COPY.label}
          <VisuallyHidden>{` ${name}`}</VisuallyHidden>
        </Button>
      </form>
      <div role="status" className={styles.outcome}>
        {outcome.kind === 'saved' ? <StatusPill state="ok">{COPY.saved}</StatusPill> : null}
      </div>
      {refused ? (
        <div role="alert" id={`${id}-refused`} className={styles.outcome}>
          <StatusPill state="bad">{COPY.notSaved}</StatusPill> {outcome.text}
        </div>
      ) : null}
    </div>
  );
}
