/** A section of a long-form page, as the contents rail lists it. */
export type TocEntry = { id: string; text: string };

/**
 * A heading's id, made from its words: lower case, letters and digits, a hyphen between runs.
 * Apostrophes join the word they sit in ("Don’t" is "dont"), so a pasted `#section` reads as the
 * heading does.
 */
export function slug(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * The contents of a page from its section headings, in order: each id made by `slug`, a repeat
 * given `-2`, `-3` and so on, an empty one named `section`.
 */
export function tocOf(headings: readonly string[]): TocEntry[] {
  const ids = new Set<string>();
  return headings.map((text) => {
    const base = slug(text);
    let id = base || 'section';
    for (let n = 2; ids.has(id); n += 1) id = `${base || 'section'}-${n}`;
    ids.add(id);
    return { id, text };
  });
}
