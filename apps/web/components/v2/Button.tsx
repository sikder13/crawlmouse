import type { ReactNode } from 'react';
import styles from './Button.module.css';

export type ButtonVariant = 'primary' | 'default' | 'quiet' | 'inverse';
export type ButtonSize = 'sm' | 'md' | 'lg';

export interface ButtonProps {
  /**
   * `primary` is the screen's one orange element (rule 3): the reader's best action. A screen
   * renders exactly one; the screen tests and the visual harness count `data-v2-primary`.
   */
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Renders a link styled as a button. */
  href?: string;
  /** Renders a non-interactive span that looks like a button, for illustrations and link interiors. */
  presentational?: boolean;
  type?: 'button' | 'submit';
  disabled?: boolean;
  /** Working on the press (sending): `aria-busy`, with the label kept; only a `<button>` carries it. */
  busy?: boolean;
  title?: string;
  className?: string;
  /** A toggle's state, as `aria-pressed`; only a `<button>` carries it. */
  pressed?: boolean;
  /** The button's name, when its text is a symbol ("+"); only a `<button>` carries it. */
  ariaLabel?: string;
  onClick?: () => void;
  children: ReactNode;
}

/** The class and the data attributes that make an element look like a button (`ButtonLink` too). */
export function buttonLook({
  variant = 'default',
  size = 'md',
  className,
}: Pick<ButtonProps, 'variant' | 'size' | 'className'>) {
  return {
    className: [
      styles.btn,
      variant === 'default' ? null : styles[variant],
      size === 'md' ? null : styles[size],
      className,
    ]
      .filter(Boolean)
      .join(' '),
    'data-v2-button': variant,
    ...(variant === 'primary' ? { 'data-v2-primary': '' } : {}),
  };
}

/** A button, a link that looks like one, or a picture of one. */
export function Button({
  variant,
  size,
  href,
  presentational = false,
  type = 'button',
  disabled = false,
  busy,
  title,
  className,
  pressed,
  ariaLabel,
  onClick,
  children,
}: ButtonProps) {
  const { className: cls, ...data } = buttonLook({ variant, size, className });

  if (presentational) {
    return (
      <span className={cls} {...data}>
        {children}
      </span>
    );
  }
  if (href !== undefined) {
    return (
      <a
        className={cls}
        href={disabled ? undefined : href}
        aria-disabled={disabled || undefined}
        title={title}
        onClick={onClick}
        {...data}
      >
        {children}
      </a>
    );
  }
  return (
    <button
      className={cls}
      type={type}
      disabled={disabled}
      title={title}
      aria-pressed={pressed}
      aria-busy={busy || undefined}
      aria-label={ariaLabel}
      onClick={onClick}
      {...data}
    >
      {children}
    </button>
  );
}
