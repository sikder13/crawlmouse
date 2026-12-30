/**
 * `error.digest` as the server knows it. For its own errors Next adds a code to what it sends the
 * browser (`<digest>@E<code>`), which the server's copy does not have.
 */
export function digestOf(error: unknown): string | null {
  const digest = (error as { digest?: unknown } | null | undefined)?.digest;
  return typeof digest === 'string' ? digest.split('@')[0] || null : null;
}
