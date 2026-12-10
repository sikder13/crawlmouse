import { Fragment } from 'react';
import styles from './SegmentScreen.module.css';

/**
 * Fix text as written by the engine, with its markdown code spans (`like this`) drawn as code
 * instead of shown with their backticks (note 183.2). An unpaired backtick is left as written.
 */
export function FixText({ text }: { text: string }) {
  const parts = text.split('`');
  if (parts.length < 3) return <>{text}</>;
  // An even count of parts means one backtick was left unpaired: the last part keeps it.
  const unpaired = parts.length % 2 === 0;
  return (
    <>
      {parts.map((part, i) => {
        if (unpaired && i === parts.length - 1) return <Fragment key={i}>{`\`${part}`}</Fragment>;
        return i % 2 === 1 ? (
          <code key={i} className={styles.inlineCode}>
            {part}
          </code>
        ) : (
          <Fragment key={i}>{part}</Fragment>
        );
      })}
    </>
  );
}
