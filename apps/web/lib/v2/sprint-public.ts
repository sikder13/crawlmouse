/**
 * Which sprint features are on for everyone, as plain data for the public pages' views. Only a server
 * entry point reads the switches (`sprintPublic()`, sprint-flags.ts) and passes the record down, so
 * a view never reads the environment. A sentence that names one of these features is shown only while
 * the feature is true here; otherwise the page keeps the sentence it has without it.
 */
export interface SprintPublic {
  /** The daily look and the hourly robots.txt read, with the screens that show them. */
  dailyWatch: boolean;
  /** The watched pages of a site: the screen that picks them and the look that reads them. */
  watchedPages: boolean;
  /** The Timeline. */
  timeline: boolean;
  /** One message per problem, from incidents. */
  incidents: boolean;
  /** Outgoing webhooks and the deploy hook. */
  webhooks: boolean;
  /** The Agency plan's Today board. */
  today: boolean;
  /** Each client's alerts sent to that client's own channel. */
  clientRouting: boolean;
  /** The monthly proof report. */
  proofReports: boolean;
  /** The buy buttons, and with them the links to /refunds. */
  directBuy: boolean;
  /** The reminder before a yearly plan renews. */
  renewalEmail: boolean;
}

/** Every switch off: what a view given no record gets. */
export const NO_SPRINT: SprintPublic = Object.freeze({
  dailyWatch: false,
  watchedPages: false,
  timeline: false,
  incidents: false,
  webhooks: false,
  today: false,
  clientRouting: false,
  proofReports: false,
  directBuy: false,
  renewalEmail: false,
});
