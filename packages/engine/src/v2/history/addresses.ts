/**
 * The address lists the repair history stores (issue #627): no duplicate, each address 1 to
 * MAX_ADDRESS_LENGTH characters, in UTF-8 byte order, which is Postgres's `collate "C"`. Addresses are
 * kept as the detector spelled them.
 */

/** The most addresses a fix's originals hold. A longer list is not stored, and never cut. */
export const MAX_ORIGINALS = 2_000;
/** The most characters an address holds, counted as Postgres counts them: code points. */
export const MAX_ADDRESS_LENGTH = 2_048;

/**
 * UTF-8 byte order, which is code point order. JavaScript's `<` compares UTF-16 units, and puts a
 * character past U+FFFF (a surrogate pair, from U+D800) before one from U+E000 to U+FFFF.
 */
export function byByteOrder(a: string, b: string): number {
  const x = a[Symbol.iterator]();
  const y = b[Symbol.iterator]();
  for (;;) {
    const p = x.next();
    const q = y.next();
    if (p.done || q.done) return Number(q.done ?? false) - Number(p.done ?? false);
    const d = p.value.codePointAt(0)! - q.value.codePointAt(0)!;
    if (d !== 0) return d;
  }
}

/** Each address once, in byte order. */
export const addressList = (urls: Iterable<string>): string[] =>
  [...new Set(urls)].sort(byByteOrder);

/**
 * The list a fix's originals are stored as, or null when it cannot be: it is empty, holds more than
 * MAX_ORIGINALS addresses, or holds one outside 1 to MAX_ADDRESS_LENGTH characters.
 */
export function originalsList(urls: readonly string[]): string[] | null {
  const list = addressList(urls);
  if (list.length === 0 || list.length > MAX_ORIGINALS) return null;
  return list.every((u) => u.length > 0 && [...u].length <= MAX_ADDRESS_LENGTH) ? list : null;
}
