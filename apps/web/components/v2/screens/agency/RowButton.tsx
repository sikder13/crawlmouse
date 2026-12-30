import { Button } from '../../Button';
import { VisuallyHidden } from '../../VisuallyHidden';

/**
 * A table row's control at the full 44px height, for a finger on a tablet as on a phone. With no
 * `href` its page is not built yet, and it is drawn disabled rather than as a link to nowhere.
 */
export function RowButton({
  label,
  href,
  context,
}: {
  label: string;
  href: string | null;
  /** Read after the label by a screen reader: which row this is. */
  context: string;
}) {
  const content = (
    <>
      {label}
      <VisuallyHidden>{` ${context}`}</VisuallyHidden>
    </>
  );
  return href === null ? (
    <Button disabled>{content}</Button>
  ) : (
    <Button href={href}>{content}</Button>
  );
}
