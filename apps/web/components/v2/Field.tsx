import type { CSSProperties } from 'react';
import layout from './layout.module.css';
import styles from './Field.module.css';
import { RuledInput, type FieldRule } from './RuledInput';

export interface FieldProps {
  id: string;
  label: string;
  /** The locked screens hide the label; it stays for screen readers. */
  hideLabel?: boolean;
  type?: 'url' | 'email' | 'text' | 'search';
  name?: string;
  placeholder?: string;
  /** What the field holds when the page opens. */
  defaultValue?: string;
  autoComplete?: string;
  required?: boolean;
  size?: 'md' | 'lg';
  /** The value cannot be used; `describedBy` names the element that says why. */
  invalid?: boolean;
  /** The id of the text that describes the field, an error message among them. */
  describedBy?: string;
  /** Checked before the form posts, so what was typed stays in the field. */
  rule?: FieldRule;
  className?: string;
  style?: CSSProperties;
}

/**
 * A labelled text input. With a hidden label it renders as siblings, and the label is absolutely
 * positioned, so it takes no room (and no gap) in a flex row.
 */
export function Field({
  id,
  label,
  hideLabel = false,
  type = 'text',
  size = 'md',
  invalid = false,
  describedBy,
  rule,
  className,
  style,
  ...input
}: FieldProps) {
  const props = {
    id,
    type,
    className: [styles.input, size === 'lg' ? styles.lg : null, className]
      .filter(Boolean)
      .join(' '),
    style,
    'aria-invalid': invalid || undefined,
    'aria-describedby': describedBy,
    ...input,
  };
  const control = rule ? <RuledInput {...props} rule={rule} /> : <input {...props} />;
  if (hideLabel) {
    return (
      <>
        <label htmlFor={id} className={layout.srOnly} data-v2-sr-only="">
          {label}
        </label>
        {control}
      </>
    );
  }
  return (
    <div className={styles.stack}>
      <label htmlFor={id} className={styles.label}>
        {label}
      </label>
      {control}
    </div>
  );
}
