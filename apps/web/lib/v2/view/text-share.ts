/**
 * The "Text it can read" column of the crawler tables (issue #594, A3). The engine writes no text
 * share on a crawler row, so a table whose rows hold none draws no column for it and says the site's
 * own share in one line under the table instead.
 */
import { percent } from '../format';

/** What a crawler row says of the text it read when the record holds no share for it. */
export const NO_TEXT_SHARE = 'not measured';

/** Whether any crawler row holds a text share. */
export const hasTextShare = (rows: readonly { text: string }[]): boolean =>
  rows.some((r) => r.text !== NO_TEXT_SHARE);

/** The site's own share in one line, or null when it was not measured. */
export const textWithoutJsLine = (share: number | null | undefined): string | null =>
  share == null ? null : `Text readable without JavaScript: ${percent(share)}% of the site’s text`;
