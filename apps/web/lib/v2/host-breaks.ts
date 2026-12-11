/**
 * Where a site name may wrap. A browser finds no break point inside "fixme.lab.crawlmouse.com", so a
 * narrow column either overflows or, with `overflow-wrap: anywhere`, breaks at the last character
 * that fits ("crawlmouse.c|om", Q1 215). The name's own break points are after a dot or a hyphen:
 * each segment here ends at one, and the card renders a <wbr> between segments.
 *
 * Split by a lookbehind on two ASCII characters, so no segment can end inside a surrogate pair.
 */
export function hostSegments(text: string): string[] {
  return text.split(/(?<=[.-])/).filter((s) => s !== '');
}
