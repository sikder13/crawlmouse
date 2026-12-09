/**
 * A line of an engine-written packet context, which marks page addresses and code between backticks
 * (markdown inline code). Paired backticks become `<code>`; a line with an odd count is shown as it is,
 * since there is no telling which backtick is the stray one.
 */
export type Span = { code: boolean; text: string };

export function codeSpans(line: string): Span[] {
  const parts = line.split('`');
  if (parts.length % 2 === 0) return [{ code: false, text: line }];
  return parts
    .map((text, i) => ({ code: i % 2 === 1, text }))
    .filter((s) => s.code || s.text !== '');
}

export function CodeSpans({ line, className }: { line: string; className?: string }) {
  return (
    <>
      {codeSpans(line).map((s, i) =>
        s.code ? (
          <code key={i} className={className}>
            {s.text}
          </code>
        ) : (
          s.text
        ),
      )}
    </>
  );
}
