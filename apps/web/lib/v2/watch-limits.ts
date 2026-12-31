/**
 * How many pages a site may have watched and how far back each plan reads its history. Here, with no
 * import, so the code that enforces them and the pages that state them read the same numbers.
 */

/** The most pages one site may have watched; the database's trigger holds the same number. */
export const WATCHED_PAGES_MAX = 25;

export const PRO_HISTORY_DAYS = 90;
export const AGENCY_HISTORY_MONTHS = 12;

/**
 * The minute of each UTC hour the robots.txt reads start at, which the example alert's time is read
 * from. The job writes its schedule itself (inngest/looks.ts); example-alert.test.ts holds the two equal.
 */
export const ROBOTS_READ_MINUTE = 37;
