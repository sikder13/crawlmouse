import type { Route } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { buttonLook, type ButtonProps } from './Button';

/**
 * A link styled as a button that changes page on the client, where `Button`'s `href` loads a new
 * document. Give it the page's final address, not one that redirects. It is not fetched ahead of
 * the click.
 */
export function ButtonLink({
  href,
  children,
  ...look
}: Pick<ButtonProps, 'variant' | 'size' | 'className'> & { href: string; children: ReactNode }) {
  return (
    <Link href={href as Route} prefetch={false} {...buttonLook(look)}>
      {children}
    </Link>
  );
}
